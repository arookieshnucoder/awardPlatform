package wtf.hackhub.application.judging;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.util.ReflectionTestUtils;
import wtf.hackhub.domain.Hackathon;
import wtf.hackhub.domain.HackathonJudge;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.JudgeScore;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.domain.Team;
import wtf.hackhub.domain.TeamMember;
import wtf.hackhub.domain.FinalSubmission;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.judging.FinalSubmissionRepository;
import wtf.hackhub.infrastructure.persistence.judging.HackathonJudgeRepository;
import wtf.hackhub.infrastructure.persistence.judging.JudgeScoreRepository;
import wtf.hackhub.infrastructure.persistence.team.TeamMemberRepository;
import wtf.hackhub.infrastructure.persistence.team.TeamRepository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class JudgingUseCasesTest {

	@Mock
	private DigitalPioneerShortlist shortlist;

	@Mock
	private wtf.hackhub.application.idea.NominationApprovalDirectory approvalDirectory;

	// ── RemoveJudgeUseCase ────────────────────────────────────────────────────

	@Mock
	wtf.hackhub.infrastructure.persistence.IdeaMutationLock mutationLock;

	@Mock
	HackathonJudgeRepository judgeRepository;

	@InjectMocks
	RemoveJudgeUseCase removeJudge;

	@Test
	void remove_judge_succeeds_when_exists() {
		UUID hackathonId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		when(judgeRepository.existsByHackathonIdAndUserId(hackathonId, userId)).thenReturn(true);

		removeJudge.execute(hackathonId, userId);

		verify(judgeRepository).deleteByHackathonIdAndUserId(hackathonId, userId);
	}

	@Test
	void remove_judge_throws_when_not_found() {
		UUID hackathonId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		when(judgeRepository.existsByHackathonIdAndUserId(hackathonId, userId)).thenReturn(false);

		assertThatThrownBy(() -> removeJudge.execute(hackathonId, userId))
				.isInstanceOf(RemoveJudgeUseCase.JudgeNotFoundException.class);
	}

	// ── SubmitJudgeScoreUseCase ───────────────────────────────────────────────

	@Mock
	JudgeScoreRepository scoreRepository;

	@Mock
	wtf.hackhub.infrastructure.persistence.idea.IdeaRepository ideaRepository;
	@Mock
	wtf.hackhub.infrastructure.persistence.idea.VotingCriteriaRepository criteriaRepository;
	@InjectMocks
	SubmitJudgeScoreUseCase submitScore;

	@Test
	void submit_score_saves_new_score_when_none_exists() {
		UUID hackathonId = UUID.randomUUID();
		UUID ideaId = UUID.randomUUID();
		UUID judgeId = UUID.randomUUID();
		UUID criterionId = UUID.randomUUID();
		JudgeScore saved = new JudgeScore(hackathonId, ideaId, judgeId, criterionId, 8, "Good");
		var idea = mock(wtf.hackhub.domain.Idea.class);
		when(idea.getHackathonId()).thenReturn(hackathonId);
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(idea));
		when(criteriaRepository.findById(criterionId))
				.thenReturn(Optional.of(new wtf.hackhub.domain.VotingCriteria(hackathonId, "Behavior", "", 70, 0)));

		when(judgeRepository.existsByHackathonIdAndUserId(hackathonId, judgeId)).thenReturn(true);
		when(scoreRepository.findByIdeaIdAndJudgeIdAndCriterionId(ideaId, judgeId, criterionId))
				.thenReturn(Optional.empty());
		when(scoreRepository.save(any())).thenReturn(saved);

		JudgeScore result = submitScore.execute(hackathonId, ideaId, judgeId, criterionId, 8, "Good");
		assertThat(result.getScore()).isEqualTo(8);
	}

	@Test
	void submit_score_updates_existing_score() {
		UUID hackathonId = UUID.randomUUID();
		UUID ideaId = UUID.randomUUID();
		UUID judgeId = UUID.randomUUID();
		UUID criterionId = UUID.randomUUID();
		JudgeScore existing = new JudgeScore(hackathonId, ideaId, judgeId, criterionId, 5, "OK");
		var idea = mock(wtf.hackhub.domain.Idea.class);
		when(idea.getHackathonId()).thenReturn(hackathonId);
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(idea));
		when(criteriaRepository.findById(criterionId))
				.thenReturn(Optional.of(new wtf.hackhub.domain.VotingCriteria(hackathonId, "Behavior", "", 70, 0)));

		when(judgeRepository.existsByHackathonIdAndUserId(hackathonId, judgeId)).thenReturn(true);
		when(scoreRepository.findByIdeaIdAndJudgeIdAndCriterionId(ideaId, judgeId, criterionId))
				.thenReturn(Optional.of(existing));
		when(scoreRepository.save(existing)).thenReturn(existing);

		submitScore.execute(hackathonId, ideaId, judgeId, criterionId, 9, "Excellent");
		assertThat(existing.getScore()).isEqualTo(9);
	}

	@Test
	void submit_score_throws_when_not_a_judge() {
		UUID hackathonId = UUID.randomUUID();
		UUID judgeId = UUID.randomUUID();
		when(judgeRepository.existsByHackathonIdAndUserId(hackathonId, judgeId)).thenReturn(false);

		assertThatThrownBy(() -> submitScore.execute(hackathonId, UUID.randomUUID(), judgeId, null, 7, null))
				.isInstanceOf(SubmitJudgeScoreUseCase.NotAJudgeException.class);
	}

	// ── UpdateHackathonJudgingConfigUseCase ───────────────────────────────────

	@Mock
	HackathonRepository hackathonRepository;

	@InjectMocks
	UpdateHackathonJudgingConfigUseCase updateConfig;

	@Test
	void update_judging_config_succeeds() {
		UUID hackathonId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(hackathonRepository.save(hackathon)).thenReturn(hackathon);

		Hackathon result = updateConfig.execute(hackathonId, Hackathon.Visibility.PUBLIC,
				Hackathon.JoinPolicy.INVITE_ONLY, Hackathon.JudgingMode.BLENDED, 70);

		assertThat(result.getVisibility()).isEqualTo(Hackathon.Visibility.PUBLIC);
		assertThat(result.getPanelWeight()).isEqualTo(70);
	}

	@Test
	void update_judging_config_invalid_weight_throws() {
		UUID hackathonId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));

		assertThatThrownBy(() -> updateConfig.execute(hackathonId, Hackathon.Visibility.PUBLIC,
				Hackathon.JoinPolicy.SELF_REGISTER, Hackathon.JudgingMode.PANEL, -1))
				.isInstanceOf(UpdateHackathonJudgingConfigUseCase.InvalidPanelWeightException.class);
	}

	@Test
	void update_judging_config_weight_over_100_throws() {
		UUID hackathonId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));

		assertThatThrownBy(() -> updateConfig.execute(hackathonId, Hackathon.Visibility.PUBLIC,
				Hackathon.JoinPolicy.SELF_REGISTER, Hackathon.JudgingMode.PANEL, 101))
				.isInstanceOf(UpdateHackathonJudgingConfigUseCase.InvalidPanelWeightException.class);
	}

	@Test
	void update_judging_config_not_found_throws() {
		UUID hackathonId = UUID.randomUUID();
		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.empty());

		assertThatThrownBy(() -> updateConfig.execute(hackathonId, null, null, null, 50))
				.isInstanceOf(UpdateHackathonJudgingConfigUseCase.HackathonNotFoundException.class);
	}

	@Test
	void execute_partial_uses_existing_values_when_null() {
		UUID hackathonId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(hackathonRepository.save(hackathon)).thenReturn(hackathon);

		updateConfig.executePartial(hackathonId, null, null, null, null);

		assertThat(hackathon.getVisibility()).isEqualTo(Hackathon.Visibility.PRIVATE);
		assertThat(hackathon.getPanelWeight()).isEqualTo(70);
	}

	// ── GetHackathonJudgesUseCase ─────────────────────────────────────────────

	@Mock
	ProfileRepository profileRepository;

	@InjectMocks
	GetHackathonJudgesUseCase getJudges;

	@Test
	void get_judges_returns_entries_with_profile() {
		UUID hackathonId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		UUID invitedBy = UUID.randomUUID();
		HackathonJudge judge = new HackathonJudge(hackathonId, userId, invitedBy);
		Profile profile = new Profile("judge@x.com", "Judge Joe", "hash");

		when(judgeRepository.findAllByHackathonId(hackathonId)).thenReturn(List.of(judge));
		when(profileRepository.findById(userId)).thenReturn(Optional.of(profile));

		List<GetHackathonJudgesUseCase.JudgeEntry> entries = getJudges.execute(hackathonId);

		assertThat(entries).hasSize(1);
		assertThat(entries.get(0).name()).isEqualTo("Judge Joe");
		assertThat(entries.get(0).email()).isEqualTo("judge@x.com");
	}

	@Test
	void get_judges_handles_missing_profile() {
		UUID hackathonId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		HackathonJudge judge = new HackathonJudge(hackathonId, userId, null);

		when(judgeRepository.findAllByHackathonId(hackathonId)).thenReturn(List.of(judge));
		when(profileRepository.findById(userId)).thenReturn(Optional.empty());

		List<GetHackathonJudgesUseCase.JudgeEntry> entries = getJudges.execute(hackathonId);

		assertThat(entries.get(0).name()).isNull();
		assertThat(entries.get(0).email()).isNull();
	}

	// ── SubmitFinalPresentationUseCase ────────────────────────────────────────

	@Mock
	FinalSubmissionRepository submissionRepository;
	@Mock
	TeamMemberRepository teamMemberRepository;
	@Mock
	TeamRepository teamRepository;

	@InjectMocks
	SubmitFinalPresentationUseCase submitFinal;

	@Test
	void submit_final_creates_new_submission() {
		UUID hackathonId = UUID.randomUUID();
		UUID teamId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		hackathon.open();
		hackathon.start();
		Team team = new Team("Alpha", "desc", hackathonId, userId);
		TeamMember leader = new TeamMember(teamId, userId, TeamMember.Role.LEADER);
		FinalSubmission saved = new FinalSubmission(hackathonId, teamId, null, "Title", "Desc", "[]", userId);

		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(teamRepository.findById(teamId)).thenReturn(Optional.of(team));
		when(teamMemberRepository.findByTeamIdAndUserId(teamId, userId)).thenReturn(Optional.of(leader));
		when(submissionRepository.findByHackathonIdAndTeamId(hackathonId, teamId)).thenReturn(Optional.empty());
		when(submissionRepository.save(any())).thenReturn(saved);

		FinalSubmission result = submitFinal.execute(hackathonId, teamId, userId, null, "Title", "Desc", "[]");
		assertThat(result.getTitle()).isEqualTo("Title");
	}

	@Test
	void submit_final_updates_existing_submission() {
		UUID hackathonId = UUID.randomUUID();
		UUID teamId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		hackathon.open();
		hackathon.start();
		Team team = new Team("Alpha", "desc", hackathonId, userId);
		TeamMember leader = new TeamMember(teamId, userId, TeamMember.Role.LEADER);
		FinalSubmission existing = new FinalSubmission(hackathonId, teamId, null, "Old", "Old", "[]", userId);

		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(teamRepository.findById(teamId)).thenReturn(Optional.of(team));
		when(teamMemberRepository.findByTeamIdAndUserId(teamId, userId)).thenReturn(Optional.of(leader));
		when(submissionRepository.findByHackathonIdAndTeamId(hackathonId, teamId)).thenReturn(Optional.of(existing));
		when(submissionRepository.save(existing)).thenReturn(existing);

		submitFinal.execute(hackathonId, teamId, userId, null, "New Title", "New desc", "[]");
		assertThat(existing.getTitle()).isEqualTo("New Title");
	}

	@Test
	void submit_final_throws_when_hackathon_not_running() {
		UUID hackathonId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);

		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));

		assertThatThrownBy(
				() -> submitFinal.execute(hackathonId, UUID.randomUUID(), UUID.randomUUID(), null, "T", "D", "[]"))
				.isInstanceOf(SubmitFinalPresentationUseCase.HackathonNotRunningException.class);
	}

	@Test
	void submit_final_throws_when_not_team_leader() {
		UUID hackathonId = UUID.randomUUID();
		UUID teamId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		hackathon.open();
		hackathon.start();
		Team team = new Team("Alpha", "desc", hackathonId, userId);
		TeamMember member = new TeamMember(teamId, userId, TeamMember.Role.MEMBER);

		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(teamRepository.findById(teamId)).thenReturn(Optional.of(team));
		when(teamMemberRepository.findByTeamIdAndUserId(teamId, userId)).thenReturn(Optional.of(member));

		assertThatThrownBy(() -> submitFinal.execute(hackathonId, teamId, userId, null, "T", "D", "[]"))
				.isInstanceOf(SubmitFinalPresentationUseCase.NotTeamLeaderException.class);
	}

	@Test
	void submit_final_throws_when_not_team_member() {
		UUID hackathonId = UUID.randomUUID();
		UUID teamId = UUID.randomUUID();
		UUID userId = UUID.randomUUID();
		Hackathon hackathon = new Hackathon("H", "D", Instant.now(), Instant.now().plusSeconds(86400), "KEY", 4, 100,
				UUID.randomUUID(), null);
		hackathon.open();
		hackathon.start();
		Team team = new Team("Alpha", "desc", hackathonId, userId);

		when(hackathonRepository.findById(hackathonId)).thenReturn(Optional.of(hackathon));
		when(teamRepository.findById(teamId)).thenReturn(Optional.of(team));
		when(teamMemberRepository.findByTeamIdAndUserId(teamId, userId)).thenReturn(Optional.empty());

		assertThatThrownBy(() -> submitFinal.execute(hackathonId, teamId, userId, null, "T", "D", "[]"))
				.isInstanceOf(SubmitFinalPresentationUseCase.NotTeamMemberException.class);
	}
	@Test
	void an_assigned_judge_can_score_an_approved_nomination() {
		UUID campaign = UUID.randomUUID(), ideaId = UUID.randomUUID(), judge = UUID.randomUUID();
		var idea = pendingNomination(campaign, false);
		idea.decideApproval("approved", "", "Owner HoD");
		when(judgeRepository.existsByHackathonIdAndUserId(campaign, judge)).thenReturn(true);
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(idea));
		when(scoreRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
		assertThat(submitScore.execute(campaign, ideaId, judge, null, 8, "").getJudgeId()).isEqualTo(judge);
	}

	@ParameterizedTest
	@ValueSource(booleans = {false, true})
	void bd_committee_cannot_submit_scores_for_its_own_nomination(boolean team) {
		UUID award = UUID.randomUUID(), judge = UUID.randomUUID();
		UUID ownId = UUID.randomUUID(), otherId = UUID.randomUUID();
		var own = new Idea("Own case", "Evidence", award, team ? UUID.randomUUID() : null, judge, "Customer Values");
		var other = pendingNomination(award, true);
		own.update("Own case", "Evidence", "Customer Values", List.of(), Idea.Status.SUBMITTED, null, null, null);
		own.submitForApproval("owner-hod@example.test", "Owner HoD");
		own.decideApproval("approved", "", "Owner HoD");
		other.decideApproval("approved", "", "Owner HoD");
		ReflectionTestUtils.setField(own, "id", ownId);
		ReflectionTestUtils.setField(other, "id", otherId);
		when(hackathonRepository.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		when(judgeRepository.existsByHackathonIdAndUserId(award, judge)).thenReturn(true);
		when(ideaRepository.findById(ownId)).thenReturn(Optional.of(own));
		when(ideaRepository.findAllByHackathonId(award)).thenReturn(List.of(own, other));

		when(shortlist.qualifiedIds(award)).thenReturn(java.util.Set.of(ownId, otherId));
		assertThat(submitScore.eligibleNominations(award, judge)).containsExactly(otherId);
		assertThatThrownBy(() -> submitScore.execute(award, ownId, judge, null, 8, ""))
				.isInstanceOf(AccessDeniedException.class);
		assertThatThrownBy(() -> submitScore.submitEvaluation(award, ownId, judge, List.of(), ""))
				.isInstanceOf(AccessDeniedException.class);
		assertThatThrownBy(() -> submitScore.checkBdScoringRestrictions(own, judge))
				.isInstanceOf(AccessDeniedException.class);
		verifyNoInteractions(scoreRepository);
	}

	@ParameterizedTest
	@ValueSource(booleans = {false, true})
	void multiple_hods_can_independently_score_the_same_nomination(boolean team) {
		UUID award = UUID.randomUUID(), ideaId = UUID.randomUUID(), firstHod = UUID.randomUUID(),
				secondHod = UUID.randomUUID();
		var idea = pendingNomination(award, team);
		idea.decideApproval("approved", "", "Owner HoD");
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(idea));
		when(approvalDirectory.reviewerKey(firstHod)).thenReturn(Optional.of("first-hod@example.test"));
		when(approvalDirectory.reviewerKey(secondHod)).thenReturn(Optional.of("second-hod@example.test"));
		var criteria = DigitalPioneerCriteria.template(award);
		criteria.forEach(criterion -> ReflectionTestUtils.setField(criterion, "id", UUID.randomUUID()));
		when(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(award)).thenReturn(criteria);
		var scores = criteria.stream()
				.map(criterion -> new SubmitJudgeScoreUseCase.CriterionScore(criterion.getId(), 8)).toList();
		when(scoreRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
		var firstEvaluation = submitScore.submitEvaluation(award, ideaId, firstHod, scores, "First HoD");
		var secondEvaluation = submitScore.submitEvaluation(award, ideaId, secondHod, scores, "Second HoD");
		assertThat(firstEvaluation).hasSize(3).extracting(JudgeScore::getJudgeId).containsOnly(firstHod);
		assertThat(secondEvaluation).hasSize(3).extracting(JudgeScore::getJudgeId).containsOnly(secondHod);

		var stored = new ArrayList<>(firstEvaluation);
		stored.addAll(secondEvaluation);
		when(scoreRepository.findAllByIdeaId(ideaId)).thenReturn(stored);
		submitScore.deleteEvaluation(award, ideaId, secondHod);
		verify(scoreRepository).deleteAll(secondEvaluation);
	}

	@Test
	void lists_all_published_nominations_to_a_hod_outside_the_nominating_department() {
		UUID award = UUID.randomUUID(), hod = UUID.randomUUID();
		var individual = pendingNomination(award, false);
		individual.decideApproval("approved", "", "Owner HoD");
		var team = pendingNomination(award, true);
		team.decideApproval("approved", "", "Owner HoD");
		var pending = pendingNomination(award, false);
		var rejected = pendingNomination(award, false);
		rejected.decideApproval("rejected", "Revise", "Owner HoD");
		var superseded = pendingNomination(award, true);
		superseded.decideApproval("approved", "", "Owner HoD");
		superseded.markSuperseded();
		var draft = new Idea("Draft", "Evidence", award, null, UUID.randomUUID(), "Customer Values");
		draft.update("Draft", "Evidence", "Customer Values", List.of(), Idea.Status.DRAFT, null, null, null);
		var nominations = List.of(individual, team, pending, rejected, superseded, draft);
		nominations.forEach(idea -> ReflectionTestUtils.setField(idea, "id", UUID.randomUUID()));
		when(approvalDirectory.reviewerKey(hod)).thenReturn(Optional.of("other-hod@example.test"));
		when(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(award))
				.thenReturn(DigitalPioneerCriteria.template(award));
		when(ideaRepository.findAllByHackathonId(award)).thenReturn(nominations);

		assertThat(submitScore.eligibleNominations(award, hod)).containsExactly(individual.getId(), team.getId());
		assertThat(submitScore.eligibleNominations(award, UUID.randomUUID())).isEmpty();
	}

	@ParameterizedTest
	@ValueSource(booleans = {false, true})
	void bd_hod_can_score_assigned_individual_and_team_even_when_also_on_committee(boolean committee) {
		var award = UUID.randomUUID();
		var hod = UUID.randomUUID();
		var individual = pendingNomination(award, false);
		var team = pendingNomination(award, false);
		team.update("Team case", "Evidence", "Customer Values", List.of(), Idea.Status.SUBMITTED, null, null,
				"[{\"type\":\"nomination\",\"nominationType\":\"team\"}]");
		for (var idea : List.of(individual, team)) {
			ReflectionTestUtils.setField(idea, "id", UUID.randomUUID());
			idea.decideApproval("approved", "", "Acting administrator");
			when(ideaRepository.findById(idea.getId())).thenReturn(Optional.of(idea));
		}
		when(hackathonRepository.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		when(judgeRepository.existsByHackathonIdAndUserId(award, hod)).thenReturn(committee);
		when(approvalDirectory.reviewerKey(hod)).thenReturn(Optional.of("owner-hod@example.test"));
		when(ideaRepository.findAllByHackathonId(award)).thenReturn(List.of(individual, team));
		when(shortlist.qualifiedIds(award)).thenReturn(java.util.Set.of(individual.getId(), team.getId()));
		assertThat(submitScore.eligibleNominations(award, hod)).containsExactly(individual.getId(), team.getId());
		assertThatThrownBy(() -> submitScore.execute(award, team.getId(), hod, null, 8, null))
				.isInstanceOf(AccessDeniedException.class).hasMessageContaining("shortlisted");
		when(shortlist.contains(award, individual.getId())).thenReturn(true);
		when(shortlist.contains(award, team.getId())).thenReturn(true);
		when(scoreRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
		assertThat(submitScore.execute(award, individual.getId(), hod, null, 8, null).getScore()).isEqualTo(8);
		assertThat(submitScore.execute(award, team.getId(), hod, null, 8, null).getScore()).isEqualTo(8);
	}

	@ParameterizedTest
	@ValueSource(booleans = {false, true})
	void bd_scoring_suspension_overrides_committee_membership_for_all_writes(boolean committee) {
		var award = UUID.randomUUID();
		var vinod = UUID.randomUUID();
		var idea = UUID.randomUUID();
		when(hackathonRepository.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		when(approvalDirectory.reviewerKey(vinod)).thenReturn(Optional.of("vio2kor@bosch.com"));
		when(judgeRepository.existsByHackathonIdAndUserId(award, vinod)).thenReturn(committee);

		assertThat(submitScore.eligibleNominations(award, vinod)).isEmpty();
		assertThatThrownBy(() -> submitScore.execute(award, idea, vinod, null, 8, null))
				.isInstanceOf(SubmitJudgeScoreUseCase.NotAJudgeException.class);
		assertThatThrownBy(() -> submitScore.submitEvaluation(award, idea, vinod, List.of(), null))
				.isInstanceOf(SubmitJudgeScoreUseCase.NotAJudgeException.class);
		assertThatThrownBy(() -> submitScore.deleteEvaluation(award, idea, vinod))
				.isInstanceOf(SubmitJudgeScoreUseCase.NotAJudgeException.class);
		assertThatThrownBy(() -> submitScore.checkBdScoringRestrictions(pendingNomination(award, false), vinod))
				.isInstanceOf(AccessDeniedException.class);
		verifyNoInteractions(mutationLock, scoreRepository);
	}

	@Test
	void bd_scoring_suspension_does_not_change_scoring_for_another_campaign() {
		var award = UUID.randomUUID();
		var vinod = UUID.randomUUID();
		var idea = pendingNomination(award, false);
		idea.decideApproval("approved", null, "HoD");
		ReflectionTestUtils.setField(idea, "id", UUID.randomUUID());
		when(hackathonRepository.findDigitalPioneerCampaignId()).thenReturn(Optional.of(UUID.randomUUID()));
		when(approvalDirectory.reviewerKey(vinod)).thenReturn(Optional.of("vio2kor@bosch.com"));
		when(ideaRepository.findAllByHackathonId(award)).thenReturn(List.of(idea));

		assertThat(submitScore.eligibleNominations(award, vinod)).containsExactly(idea.getId());
	}

	@Test
	void shortlist_uses_shared_vote_ranks_within_the_pool_before_any_reviewer_exclusions() {
		var award = UUID.randomUUID();
		var candidates = new ArrayList<Idea>();
		for (int votes : List.of(10, 8, 8, 6, 30)) {
			var idea = pendingNomination(award, false);
			ReflectionTestUtils.setField(idea, "id", UUID.randomUUID());
			ReflectionTestUtils.setField(idea, "votes", votes);
			if (votes != 30) idea.decideApproval("approved", null, "HoD");
			candidates.add(idea);
		}
		var team = pendingNomination(award, true);
		team.decideApproval("approved", null, "HoD");
		ReflectionTestUtils.setField(team, "id", UUID.randomUUID());
		candidates.add(team);
		assertThat(DigitalPioneerShortlist.qualifiers(candidates, "Individual", 2)).containsExactlyInAnyOrder(
				candidates.get(0).getId(), candidates.get(1).getId(), candidates.get(2).getId());
		assertThat(DigitalPioneerShortlist.qualifiers(candidates, "Customer Values", 2)).containsExactly(team.getId());
		assertThat(DigitalPioneerShortlist.qualifiers(candidates, "Collaboration to Win", 2)).isEmpty();
	}

	private static Idea pendingNomination(UUID award, boolean team) {
		var idea = new Idea("Case", "Evidence", award, team ? UUID.randomUUID() : null, UUID.randomUUID(),
				"Customer Values");
		idea.update("Case", "Evidence", "Customer Values", List.of(), Idea.Status.SUBMITTED, null, null, null);
		idea.submitForApproval("owner-hod@example.test", "Owner HoD");
		return idea;
	}

	@Test
	void rejects_case_from_another_award() {
		UUID award = UUID.randomUUID(), ideaId = UUID.randomUUID(), judge = UUID.randomUUID();
		when(judgeRepository.existsByHackathonIdAndUserId(award, judge)).thenReturn(true);
		var idea = mock(wtf.hackhub.domain.Idea.class);
		when(idea.getHackathonId()).thenReturn(UUID.randomUUID());
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(idea));
		assertThatThrownBy(() -> submitScore.execute(award, ideaId, judge, null, 8, ""))
				.isInstanceOf(IllegalArgumentException.class);
		verifyNoInteractions(scoreRepository);
	}

	@Test
	void rejects_incomplete_atomic_evaluation_without_writing_scores() {
		UUID award = UUID.randomUUID(), judge = UUID.randomUUID(), criterion = UUID.randomUUID(),
				ideaId = UUID.randomUUID();
		when(judgeRepository.existsByHackathonIdAndUserId(award, judge)).thenReturn(true);
		when(ideaRepository.findById(ideaId)).thenReturn(Optional.of(
				new wtf.hackhub.domain.Idea("Case", "Evidence", award, null, UUID.randomUUID(), "Customer Values")));
		when(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(award)).thenReturn(List.of());
		assertThatThrownBy(() -> submitScore.submitEvaluation(award, ideaId, judge,
				List.of(new SubmitJudgeScoreUseCase.CriterionScore(criterion, 8)), "Evidence"))
				.isInstanceOf(IllegalArgumentException.class);
		verifyNoInteractions(scoreRepository);
	}

}
