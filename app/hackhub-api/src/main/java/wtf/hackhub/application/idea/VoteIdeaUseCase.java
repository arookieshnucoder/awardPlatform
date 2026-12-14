package wtf.hackhub.application.idea;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.IdeaVote;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.domain.VotingParticipant;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaVoteRepository;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Toggle vote on an idea (vote/unvote). Replaces the broken ideaService.ts
 * voteIdea() which was disabled due to 406 errors. The votes counter on Idea is
 * maintained by a DB trigger (fn_update_idea_vote_count).
 */
@Service
public class VoteIdeaUseCase {
	private static final Instant BD_VOTING_CLOSES_AT = OffsetDateTime.parse("2026-12-12T00:00:00+08:00").toInstant();
	private final Clock clock;
	private final IdeaMutationLock mutationLock;
	private final LegacyVotingRules votingRules;

	private final NomineeDirectory directory;

	private final IdeaRepository ideaRepository;
	private final IdeaVoteRepository voteRepository;
	private final ProfileRepository profileRepository;

	public VoteIdeaUseCase(IdeaRepository ideaRepository, IdeaVoteRepository voteRepository,
			ProfileRepository profileRepository, NomineeDirectory directory, IdeaMutationLock mutationLock,
			LegacyVotingRules votingRules, Clock clock) {
		this.ideaRepository = ideaRepository;
		this.mutationLock = mutationLock;
		this.voteRepository = voteRepository;
		this.profileRepository = profileRepository;
		this.directory = directory;
		this.votingRules = votingRules;
		this.clock = clock;
	}

	public record Result(boolean voted, long voteCount) {
	}

	// All ballot writes, including withdrawals by administrators, share the same cutoff.
	private LegacyVotingRules.Rules requireVotingOpen(UUID campaign) {
		var rules = votingRules.current().forAward(campaign);
		if (rules.digitalPioneer() && !clock.instant().isBefore(BD_VOTING_CLOSES_AT)) {
			throw new VotingClosedException();
		}
		return rules;
	}

	@Transactional
	public Result execute(UUID ideaId, UUID userId) {
		mutationLock.acquire(ideaId);
		Idea idea = findIdea(ideaId);
		idea.requireApprovalPublished();
		Profile voterProfile = profileRepository.findByIdForUpdate(userId)
				.orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireRosterMembership(voterProfile);

		var rules = requireVotingOpen(idea.getHackathonId());
		Optional<IdeaVote> existing = voteRepository.findByIdeaIdAndUserId(ideaId, userId);

		if (existing.isPresent()) {
			requireParticipant(voterProfile);
			voteRepository.delete(existing.get());
			return new Result(false, voteRepository.countByIdeaId(ideaId));
		}
		record(idea, voterProfile, rules);
		return new Result(true, voteRepository.countByIdeaId(ideaId));
	}

	private void record(Idea idea, Profile voterProfile, LegacyVotingRules.Rules rules) {
		var voter = requireParticipant(voterProfile);
		boolean team = idea.getTeamId() != null;
		boolean perCategory = team || "category".equals(rules.individualScope());
		var currentVotes = voteRepository.findAllByUserIdAndHackathonId(voterProfile.getId(), idea.getHackathonId());
		var selected = currentVotes.stream().map(IdeaVote::getIdeaId).map(ideaRepository::findById)
				.flatMap(Optional::stream).filter(prior -> team == (prior.getTeamId() != null))
				.filter(prior -> !perCategory || track(idea).equals(track(prior))).toList();
		int limit = team ? rules.teamPerCategory() : rules.individualLimit();
		if (selected.size() >= limit) {
			if (rules.digitalPioneer()) throw new VoteLimitExceededException(limit, team);
			throw new VoteLimitExceededException(limit);
		}
		if (!team && rules.departmentLimit() != null) {
			String voterDepartment = departmentCode(voter.getOrganizationalUnit());
			long ownVotes = selected.stream().map(this::resolveProjectOwner)
					.map(VotingParticipant::getOrganizationalUnit).map(VoteIdeaUseCase::departmentCode)
					.filter(voterDepartment::equalsIgnoreCase).count();
			boolean ownDepartment = voterDepartment
					.equalsIgnoreCase(departmentCode(resolveProjectOwner(idea).getOrganizationalUnit()));
			if (ownDepartment && ownVotes >= rules.departmentLimit()) {
				throw new OwnDepartmentVoteLimitExceededException(voterDepartment, rules.departmentLimit());
			}
			if (!ownDepartment && selected.size() - ownVotes >= rules.departmentLimit()) {
				throw new IllegalArgumentException(
						"At most " + rules.departmentLimit() + " votes per award category may go outside your department.");
			}
		}
		voteRepository.save(new IdeaVote(idea.getId(), voterProfile.getId()));
	}

	/**
	 * Record selected votes atomically. Retrying a click never toggles votes off.
	 */
	@Transactional
	public void submit(List<UUID> ideaIds, UUID userId) {
		submit(null, ideaIds, userId);
	}

	@Transactional
	public void submit(UUID campaign, List<UUID> ideaIds, UUID userId) {
		if (ideaIds == null || ideaIds.isEmpty() || ideaIds.stream().anyMatch(java.util.Objects::isNull))
			throw new IllegalArgumentException("Select at least one nominee before submitting.");
		var ids = ideaIds.stream().distinct().sorted().toList();
		// Match the nomination mutation lock order before taking the voter lock.
		ids.forEach(mutationLock::acquire);
		Profile voterProfile = profileRepository.findByIdForUpdate(userId)
				.orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireRosterMembership(voterProfile);
		var ideas = ids.stream().map(this::findIdea).toList();
		UUID expected = campaign == null ? ideas.getFirst().getHackathonId() : campaign;
		for (var idea : ideas) requireCampaign(expected, idea);
		var rules = requireVotingOpen(expected);
		for (var idea : ideas) {
			if (voteRepository.findByIdeaIdAndUserId(idea.getId(), userId).isEmpty()) {
				idea.requireApprovalPublished();
				record(idea, voterProfile, rules);
			}
		}
	}

	private Idea findIdea(UUID id) {
		return ideaRepository.findById(id).orElseThrow(() -> new IdeaNotFoundException(id));
	}

	private static void requireCampaign(UUID campaign, Idea idea) {
		if (!campaign.equals(idea.getHackathonId())) throw new IllegalArgumentException("Select nominations from one award.");
	}

	/**
	 * Delete only this user's record; repeating a deletion cannot create a vote.
	 */
	@Transactional
	public void deleteRecord(UUID ideaId, UUID userId) {
		deleteRecord(null, ideaId, userId);
	}

	@Transactional
	public void deleteRecord(UUID campaign, UUID ideaId, UUID userId) {
		mutationLock.acquire(ideaId);
		Idea idea = ideaRepository.findById(ideaId).orElse(null);
		if (idea == null) {
			if (campaign == null) return;
			throw new IdeaNotFoundException(ideaId);
		}
		if (campaign != null) requireCampaign(campaign, idea);
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireVotingOpen(idea.getHackathonId());
		voteRepository.findByIdeaIdAndUserId(ideaId, userId).ifPresent(voteRepository::delete);
	}

	/**
	 * Explicitly reset a user's track, including invalid ballots left by older
	 * rules.
	 */
	@Transactional
	public void clearTrack(UUID hackathonId, UUID userId, String category) {
		if (category == null || category.isBlank())
			throw new IllegalArgumentException("An award category is required");
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireVotingOpen(hackathonId);
		var selected = voteRepository
				.findAllByUserIdAndHackathonId(userId,
						hackathonId)
				.stream()
				.filter(vote -> ideaRepository.findById(vote.getIdeaId()).map(idea -> wtf.hackhub.domain.AwardTrack
						.normalize(category, java.util.List.of()).equals(track(idea))).orElse(false))
				.toList();
		voteRepository.deleteAll(selected);
	}

	/**
	 * Reset the signed-in user's entire ballot atomically, under the same voter
	 * lock as toggle.
	 */
	@Transactional
	public void clearAll(UUID userId) {
		clearAll(null, userId);
	}

	@Transactional
	public void clearAll(UUID campaign, UUID userId) {
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
		if (campaign == null) {
			// Older clients omitted the award. Only a single unambiguous ballot can be cleared safely.
			var ballots = voteRepository.findBallotCampaignIds(userId);
			if (ballots.isEmpty()) return;
			if (ballots.size() != 1) throw new IllegalArgumentException("Specify which award's votes to clear.");
			campaign = ballots.getFirst();
		}
		requireVotingOpen(campaign);
		voteRepository.deleteAll(voteRepository.findAllByUserIdAndHackathonId(userId, campaign));
	}

	private void requireRosterMembership(Profile profile) {
		if (!directory.isAdminOrRosterParticipant(profile)) {
			throw new ParticipantNotEligibleException(profile.getId());
		}
	}

	private VotingParticipant requireParticipant(Profile profile) {
		return directory.resolveParticipant(profile).orElseThrow(() -> new ParticipantNotEligibleException(profile.getId()));
	}

	private static String track(Idea idea) {
		return wtf.hackhub.domain.AwardTrack.normalize(idea.getCategory(), idea.getTags());
	}

	private VotingParticipant resolveProjectOwner(Idea idea) {
		Profile profile = profileRepository.findById(nomineeId(idea))
				.orElseThrow(() -> new ProjectDepartmentUnknownException(idea.getId()));
		return directory.resolveParticipant(profile)
				.orElseThrow(() -> new ProjectDepartmentUnknownException(idea.getId()));
	}

	static UUID nomineeId(Idea idea) {
		if (idea.getProjectAttachments() == null || idea.getProjectAttachments().isBlank())
			return idea.getCreatedBy();
		try {
			var attachments = new ObjectMapper().readTree(idea.getProjectAttachments());
			for (var attachment : attachments) {
				if ("nomination".equals(attachment.path("type").asText()) && attachment.hasNonNull("nomineeUserId")) {
					return UUID.fromString(attachment.get("nomineeUserId").asText());
				}
			}
		} catch (Exception ex) {
			throw new ProjectDepartmentUnknownException(idea.getId());
		}
		return idea.getCreatedBy();
	}

	static String normalizeIdentity(String value) {
		return NomineeDirectory.normalizeIdentity(value);
	}
	static String departmentCode(String value) {
		return NomineeDirectory.departmentCode(value);
	}

	public static class IdeaNotFoundException extends RuntimeException {
		public IdeaNotFoundException(UUID id) {
			super("Idea not found: " + id);
		}
	}

	public static class ParticipantNotEligibleException extends RuntimeException {
		public ParticipantNotEligibleException(UUID userId) {
			super("Only folks from the BD department can vote.");
		}
	}

	public static class ProjectDepartmentUnknownException extends RuntimeException {
		public ProjectDepartmentUnknownException(UUID ideaId) {
			super("Project owner is not uniquely matched to the BD participant roster: " + ideaId);
		}
	}

	public static class VotingClosedException extends RuntimeException {
		public VotingClosedException() {
			super("The voting period has ended.");
		}
	}

	public static class VoteLimitExceededException extends RuntimeException {
		public VoteLimitExceededException(int limit) {
			super("Each participant can cast at most " + limit + " votes per award category.");
		}
		public VoteLimitExceededException(int limit, boolean team) {
			super(team ? "This Team category allows up to " + limit
					+ " votes. To change your selection, you can withdraw a vote in this category first."
					: "The three Individual categories share a limit of " + limit
					+ " votes. To change your selection, you can withdraw an Individual vote in any category first.");
		}
	}

	public static class OwnDepartmentVoteLimitExceededException extends RuntimeException {
		public OwnDepartmentVoteLimitExceededException(String department, int limit) {
			super("At most " + limit + " votes may be cast for projects from your department (" + department + ").");
		}
	}
}
