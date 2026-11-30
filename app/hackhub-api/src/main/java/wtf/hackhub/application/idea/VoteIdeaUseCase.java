package wtf.hackhub.application.idea;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.IdeaVote;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaVoteRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Toggle vote on an idea (vote/unvote). Replaces the broken ideaService.ts
 * voteIdea() which was disabled due to 406 errors. The votes counter on Idea is
 * maintained by a DB trigger (fn_update_idea_vote_count).
 * 在事务内校验投票资格和额度，保存或撤销员工投票。
 */
@Service
public class VoteIdeaUseCase {
	private static final int TEAM_VOTES_PER_CATEGORY = 5;

	private final IdeaMutationLock mutationLock;
	@org.springframework.beans.factory.annotation.Value("${app.voting.max-individual-votes-per-award:5}")
	private int maxIndividualVotesPerAward = 5;

	private final NomineeDirectory directory;

	private final IdeaRepository ideaRepository;
	private final IdeaVoteRepository voteRepository;
	private final ProfileRepository profileRepository;

	public VoteIdeaUseCase(IdeaRepository ideaRepository, IdeaVoteRepository voteRepository,
			ProfileRepository profileRepository, NomineeDirectory directory, IdeaMutationLock mutationLock) {
		this.ideaRepository = ideaRepository;
		this.mutationLock = mutationLock;
		this.voteRepository = voteRepository;
		this.profileRepository = profileRepository;
		this.directory = directory;
	}

	/**
	 * 兼容单条投票切换的业务结果。
	 *
	 * @param voted 操作后是否仍有当前用户的投票
	 * @param voteCount 操作后该提名的员工票数
	 */
	public record Result(boolean voted, long voteCount) {
	}

	/**
	 * 处理单条提名的投票或撤销。新投票会校验展示资格、员工名单和对应的投票额度。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 当前用户的账号 ID
	 * @return 更新后的本人投票状态及总票数
	 */
	@Transactional
	public Result execute(UUID ideaId, UUID userId) {
		mutationLock.acquire(ideaId);
		Idea idea = ideaRepository.findById(ideaId).orElseThrow(() -> new IdeaNotFoundException(ideaId));
		idea.requireApprovalPublished();
		Profile voterProfile = profileRepository.findByIdForUpdate(userId)
				.orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireRosterMembership(voterProfile);

		Optional<IdeaVote> existing = voteRepository.findByIdeaIdAndUserId(ideaId, userId);

		directory.resolveParticipant(voterProfile)
				.orElseThrow(() -> new ParticipantNotEligibleException(userId));
		if (existing.isPresent()) {
			voteRepository.delete(existing.get());
			return new Result(false, voteRepository.countByIdeaId(ideaId));
		}
		boolean teamVote = idea.getTeamId() != null;
		String category = teamVote ? track(idea) : null;
		long usedVotes = voteRepository.findAllByUserIdAndHackathonId(userId, idea.getHackathonId()).stream()
				.map(IdeaVote::getIdeaId).map(ideaRepository::findById).flatMap(Optional::stream)
				.filter(votedIdea -> teamVote == (votedIdea.getTeamId() != null))
				.filter(votedIdea -> !teamVote || category.equals(track(votedIdea)))
				.count();
		int limit = teamVote ? TEAM_VOTES_PER_CATEGORY : maxIndividualVotesPerAward;
		if (usedVotes >= limit) {
			throw new VoteLimitExceededException(limit, teamVote);
		}
		voteRepository.save(new IdeaVote(ideaId, userId));
		long count = voteRepository.countByIdeaId(ideaId);
		return new Result(true, count);
	}

	/**
	 * Record selected votes atomically. Retrying a click never toggles votes off.
	 * 原子保存一批选中的投票。已有票直接保留，适用于 BD 的显式提交操作。
	 *
	 * @param ideaIds 待处理的提名 ID 集合
	 * @param userId 当前用户的账号 ID
	 */
	@Transactional
	public void submit(List<UUID> ideaIds, UUID userId) {
		if (ideaIds == null || ideaIds.isEmpty() || ideaIds.stream().anyMatch(java.util.Objects::isNull))
			throw new IllegalArgumentException("Select at least one nominee before submitting.");
		var ids = ideaIds.stream().distinct().sorted().toList();
		// Match the nomination mutation lock order before taking the voter lock.
		ids.forEach(mutationLock::acquire);
		Profile voterProfile = profileRepository.findByIdForUpdate(userId)
				.orElseThrow(() -> new ParticipantNotEligibleException(userId));
		requireRosterMembership(voterProfile);
		for (UUID id : ids) {
			if (voteRepository.findByIdeaIdAndUserId(id, userId).isEmpty())
				execute(id, userId);
		}
	}

	/**
	 * Delete only this user's record; repeating a deletion cannot create a vote.
	 * 删除当前用户给指定提名的票，重复撤回时保持无票状态。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 当前用户的账号 ID
	 */
	@Transactional
	public void deleteRecord(UUID ideaId, UUID userId) {
		mutationLock.acquire(ideaId);
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
		voteRepository.findByIdeaIdAndUserId(ideaId, userId).ifPresent(voteRepository::delete);
	}

	/**
	 * Explicitly reset a user's track, including invalid ballots left by older
	 * rules.
	 * 清除当前用户在指定活动和赛道下的票。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @param category 提名赛道名称
	 */
	@Transactional
	public void clearTrack(UUID hackathonId, UUID userId, String category) {
		if (category == null || category.isBlank())
			throw new IllegalArgumentException("An award category is required");
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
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
	 * 撤回当前用户的全部选票。
	 *
	 * @param userId 当前用户的账号 ID
	 */
	@Transactional
	public void clearAll(UUID userId) {
		profileRepository.findByIdForUpdate(userId).orElseThrow(() -> new ParticipantNotEligibleException(userId));
		voteRepository.deleteAll(voteRepository.findAllByUserId(userId));
	}

	/**
	 * 检查账号是否满足管理员或员工名单资格。
	 *
	 * @param profile 待匹配或校验的账号资料
	 * @throws ParticipantNotEligibleException 当前账号无投票资格时
	 */
	private void requireRosterMembership(Profile profile) {
		if (!directory.isAdminOrRosterParticipant(profile)) {
			throw new ParticipantNotEligibleException(profile.getId());
		}
	}

	/**
	 * 取得投票分组使用的统一赛道标识。
	 *
	 * @param idea 提名实体
	 * @return 规范化后的赛道名称
	 */
	private static String track(Idea idea) {
		return wtf.hackhub.domain.AwardTrack.normalize(idea.getCategory(), idea.getTags());
	}

	/**
	 * 从提名 JSON 取被提名人账号，兼容用提交人标识的历史记录。
	 *
	 * @param idea 提名实体
	 * @return 用于校验提名是否更换了被提名人的账号 ID
	 */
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

	public static class VoteLimitExceededException extends RuntimeException {
		public VoteLimitExceededException(int limit, boolean teamVote) {
			super(teamVote
					? "This Team category allows up to " + limit
							+ " votes. To change your selection, you can withdraw a vote in this category first."
					: "The three Individual categories share a limit of " + limit
							+ " votes. To change your selection, you can withdraw an Individual vote in any category first.");
		}
	}

}
