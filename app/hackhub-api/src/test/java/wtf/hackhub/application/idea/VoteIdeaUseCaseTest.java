package wtf.hackhub.application.idea;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;
import wtf.hackhub.domain.*;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.idea.*;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class VoteIdeaUseCaseTest {
	IdeaRepository ideas = mock(IdeaRepository.class);
	IdeaVoteRepository votes = mock(IdeaVoteRepository.class);
	ProfileRepository profiles = mock(ProfileRepository.class);
	VotingParticipantRepository roster = mock(VotingParticipantRepository.class);
	IdeaMutationLock lock = mock(IdeaMutationLock.class);
	HackathonRepository campaigns = mock(HackathonRepository.class);
	Clock clock = mock(Clock.class);
	VoteIdeaUseCase useCase = new VoteIdeaUseCase(ideas, votes, profiles,
			new NomineeDirectory(profiles, roster, mock(NominationApprovalDirectory.class)), lock, new LegacyVotingRules(campaigns, 4, 5), clock);
	UUID voter, award = UUID.randomUUID();
	Map<UUID, Idea> nominations = new HashMap<>();
	Map<UUID, Profile> people = new HashMap<>();
	Map<String, VotingParticipant> participants = new HashMap<>();
	Map<UUID, IdeaVote> ballot = new HashMap<>();

	UUID person(String name, String org) {
		UUID id = UUID.randomUUID();
		people.put(id, new Profile(name + "@bosch.com", name, "hash"));
		ReflectionTestUtils.setField(people.get(id), "id", id);
		if (org != null)
			participants.put(VoteIdeaUseCase.normalizeIdentity(name),
					new VotingParticipant(id.toString(), org, name, VoteIdeaUseCase.normalizeIdentity(name)));
		return id;
	}
	UUID nomination(String org, String track) {
		UUID owner = person("person" + nominations.size(), org);
		Idea idea = new Idea("Contribution", "Evidence", award, null, owner, track);
		UUID id = UUID.randomUUID();
		ReflectionTestUtils.setField(idea, "id", id);
		nominations.put(id, idea);
		return id;
	}
	@BeforeEach
	void setup() {
		when(clock.instant()).thenReturn(Instant.parse("2026-12-11T15:59:59.999Z"));
		voter = person("alice.wang", "BD/DPA-SRE3");
		when(ideas.findById(any())).thenAnswer(c -> Optional.ofNullable(nominations.get(c.getArgument(0))));
		when(profiles.findByIdForUpdate(any())).thenAnswer(c -> Optional.ofNullable(people.get(c.getArgument(0))));
		when(profiles.findById(any())).thenAnswer(c -> Optional.ofNullable(people.get(c.getArgument(0))));
		when(roster.findAllByNormalizedName(anyString())).thenAnswer(c -> {
			var p = participants.get(c.getArgument(0));
			return p == null ? List.of() : List.of(p);
		});
		when(votes.findByIdeaIdAndUserId(any(), any()))
				.thenAnswer(c -> Optional.ofNullable(ballot.get(c.getArgument(0))));
		when(votes.findAllByUserIdAndHackathonId(any(), any())).thenAnswer(c -> ballot.values().stream()
				.filter(v -> nominations.get(v.getIdeaId()).getHackathonId().equals(c.getArgument(1))).toList());
		when(votes.save(any())).thenAnswer(c -> {
			IdeaVote v = c.getArgument(0);
			ballot.put(v.getIdeaId(), v);
			return v;
		});
		doAnswer(c -> {
			ballot.remove(((IdeaVote) c.getArgument(0)).getIdeaId());
			return null;
		}).when(votes).delete(any());
		when(votes.countByIdeaId(any())).thenAnswer(c -> ballot.containsKey(c.getArgument(0)) ? 1L : 0L);
	}
	@ParameterizedTest
	@ValueSource(booleans = {false, true})
	void bd_cutoff_blocks_all_ballot_changes_even_for_admins(boolean admin) {
		if (admin) ReflectionTestUtils.setField(people.get(voter), "role", Profile.Role.ADMIN);
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		UUID existing = nomination("BD/BA-AP", "Customer Values");
		UUID other = teamNomination("Customer Values");
		useCase.submit(award, List.of(existing), voter);
		when(clock.instant()).thenReturn(Instant.parse("2026-12-11T16:00:00Z"));
		when(votes.findBallotCampaignIds(voter)).thenReturn(List.of(award));
		clearInvocations(votes);

		var closed = VoteIdeaUseCase.VotingClosedException.class;
		assertThatThrownBy(() -> useCase.execute(existing, voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.execute(other, voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.submit(award, List.of(existing, other), voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.submit(List.of(other), voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.deleteRecord(award, existing, voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.deleteRecord(existing, voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.clearTrack(award, voter, "Customer Values")).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.clearAll(award, voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.clearAll(voter)).isInstanceOf(closed);
		assertThatThrownBy(() -> useCase.deleteRecord(UUID.randomUUID(), existing, voter)).isInstanceOf(IllegalArgumentException.class);
		verify(votes, never()).save(any());
		verify(votes, never()).delete(any());
		verify(votes, never()).deleteAll(anyIterable());
		assertThat(ballot).containsOnlyKeys(existing);
	}

	@Test
	void other_campaigns_remain_writable_after_bd_closes() {
		when(clock.instant()).thenReturn(Instant.parse("2026-12-14T03:00:00Z"));
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(UUID.randomUUID()));
		UUID target = nomination("BD/BA-AP", "Customer Values");
		useCase.submit(award, List.of(target), voter);
		assertThat(ballot).containsOnlyKeys(target);
		useCase.deleteRecord(target, voter);
		assertThat(ballot).isEmpty();
	}

	@Test
	void org_code_does_not_allow_non_roster_participants_or_managers_to_vote() {
		UUID outsider = person("outside.employee", null);
		Profile profile = people.get(outsider);
		profile.syncSsoDepartment("BD/DPA-SRE3");
		for (Profile.Role role : List.of(Profile.Role.PARTICIPANT, Profile.Role.MANAGER)) {
			ReflectionTestUtils.setField(profile, "role", role);
			for (boolean team : List.of(false, true)) {
				UUID target = nomination("BD/BA-AP", "Customer Values");
				if (team)
					ReflectionTestUtils.setField(nominations.get(target), "teamId", UUID.randomUUID());
				assertThatThrownBy(() -> useCase.execute(target, outsider))
						.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class)
						.hasMessage("Only folks from the BD department can vote.");
			}
		}
		assertThat(ballot).isEmpty();
		verify(votes, never()).save(any());
	}

	@Test
	void non_roster_batch_cannot_save_any_new_votes() {
		UUID outsider = person("outside.employee", null);
		people.get(outsider).syncSsoDepartment("BD/DPA-SRE3");
		UUID first = nomination("BD/DPA-SRE1", "Customer Values");
		UUID second = nomination("BD/BA-AP", "Customer Values");
		assertThatThrownBy(() -> useCase.submit(List.of(first, second), outsider))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class);
		verify(votes, never()).save(any());
		assertThat(ballot).isEmpty();
	}

	@Test
	void non_roster_batch_is_rejected_even_when_all_votes_already_exist() {
		UUID target = nomination("BD/BA-AP", "Customer Values");
		ballot.put(target, new IdeaVote(target, voter));
		participants.remove(VoteIdeaUseCase.normalizeIdentity(people.get(voter).getName()));
		people.get(voter).syncSsoDepartment("BD/DPA-SRE3");
		assertThatThrownBy(() -> useCase.submit(List.of(target), voter))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class)
				.hasMessage("Only folks from the BD department can vote.");
		assertThat(ballot).containsOnlyKeys(target);
	}

	@Test
	void admin_with_department_can_vote_without_roster_membership_but_keeps_vote_limits() {
		UUID admin = person("platform.admin", null);
		Profile profile = people.get(admin);
		profile.syncSsoDepartment("BD/DPA-SRE3");
		ReflectionTestUtils.setField(profile, "role", Profile.Role.ADMIN);
		for (int i = 0; i < 3; i++) {
			UUID target = nomination("BD/BA-AP", "Customer Values");
			ReflectionTestUtils.setField(nominations.get(target), "teamId", UUID.randomUUID());
			useCase.submit(List.of(target), admin);
		}
		UUID fourth = nomination("BD/BA-AP", "Customer Values");
		ReflectionTestUtils.setField(nominations.get(fourth), "teamId", UUID.randomUUID());
		assertThatThrownBy(() -> useCase.execute(fourth, admin))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThat(ballot).hasSize(3);
	}

	@Test
	void roster_user_with_org_code_can_still_vote_and_keep_existing_department_source() {
		people.get(voter).syncSsoDepartment("BD/DPA-SRE3");
		useCase.submit(List.of(nomination("BD/DPA-SRE1", "Customer Values")), voter);
		assertThat(ballot).hasSize(1);
	}

	@Test
	void voter_removed_from_roster_can_delete_an_existing_record() {
		UUID target = nomination("BD/BA-AP", "Customer Values");
		useCase.submit(List.of(target), voter);
		participants.clear();
		useCase.deleteRecord(target, voter);
		assertThat(ballot).isEmpty();
	}

	@Test
	void submitting_a_cart_is_idempotent_and_preserves_existing_votes() {
		UUID first = nomination("BD/DPA-SRE3", "Customer Values");
		UUID second = nomination("BD/BA-AP", "Customer Values");
		useCase.submit(List.of(first, second, first), voter);
		useCase.submit(List.of(first, second), voter);
		assertThat(ballot).containsOnlyKeys(first, second);
		verify(votes, times(2)).save(any());
		verify(votes, never()).delete(any());
	}

	@Test
	void submitted_votes_count_towards_subsequent_cart_limits() {
		useCase.submit(
				List.of(nomination("BD/DPA-SRE3", "Customer Values"), nomination("BD/DPA-SRE2", "Customer Values")),
				voter);
		assertThatThrownBy(() -> useCase.submit(List.of(nomination("BD/DPA-XYZ", "Customer Values")), voter))
				.isInstanceOf(VoteIdeaUseCase.OwnDepartmentVoteLimitExceededException.class);
		assertThat(ballot).hasSize(2);
	}

	@Test
	void submitting_locks_all_ideas_in_order_before_the_voter() {
		UUID first = nomination("BD/DPA-SRE3", "Customer Values");
		UUID second = nomination("BD/BA-AP", "Customer Values");
		useCase.submit(List.of(second, first), voter);
		var order = inOrder(lock, profiles);
		for (UUID id : List.of(first, second).stream().sorted().toList())
			order.verify(lock).acquire(id);
		order.verify(profiles).findByIdForUpdate(voter);
	}

	@Test
	void deleting_a_record_is_idempotent_and_scoped_to_the_signed_in_user() {
		UUID idea = nomination("BD/DPA-SRE3", "Customer Values");
		useCase.submit(List.of(idea), voter);
		clearInvocations(votes);
		useCase.deleteRecord(idea, voter);
		useCase.deleteRecord(idea, voter);
		assertThat(ballot).isEmpty();
		verify(votes, times(2)).findByIdeaIdAndUserId(idea, voter);
		verify(votes, times(1)).delete(any());
		verify(votes, never()).save(any());
	}

	@Test
	void clear_all_reads_only_own_ballot_under_voter_lock() {
		UUID own = nomination("BD/DPA-SRE3", "Customer Values");
		UUID outside = nomination("BD/BA-AP", "Innovation Breakthrough");
		var selected = List.of(new IdeaVote(own, voter), new IdeaVote(outside, voter));
		when(votes.findBallotCampaignIds(voter)).thenReturn(List.of(award));
		when(votes.findAllByUserIdAndHackathonId(voter, award)).thenReturn(selected);
		useCase.clearAll(voter);
		var ordered = inOrder(profiles, votes);
		ordered.verify(profiles).findByIdForUpdate(voter);
		ordered.verify(votes).findBallotCampaignIds(voter);
		ordered.verify(votes).findAllByUserIdAndHackathonId(voter, award);
		ordered.verify(votes).deleteAll(selected);
		verifyNoInteractions(lock);
	}

	@Test
	void linked_award_shares_five_individual_votes_across_tracks_and_allows_five_teams_each_track() {
		UUID bd = award;
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(bd));
		for (int i = 0; i < 5; i++) {
			useCase.execute(nomination("BD/DPA-SRE3", i % 2 == 0 ? "Customer Values" : "Collaboration to Win"), voter);
		}
		assertThatThrownBy(() -> useCase.execute(nomination("BD/BA-AP", "Innovation Breakthrough"), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class).hasMessageContaining("Individual categories share a limit of 5");
		for (String track : List.of("Customer Values", "Innovation Breakthrough")) {
			for (int i = 0; i < 6; i++) {
				UUID id = nomination("BD/BA-AP", track);
				ReflectionTestUtils.setField(nominations.get(id), "teamId", UUID.randomUUID());
				if (i < 5) useCase.submit(bd, List.of(id), voter);
				else assertThatThrownBy(() -> useCase.submit(bd, List.of(id), voter))
						.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
			}
		}
		award = UUID.randomUUID();
		useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter);
		useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter))
				.isInstanceOf(VoteIdeaUseCase.OwnDepartmentVoteLimitExceededException.class);
	}

	@Test
	void digital_pioneer_preserves_the_resolved_voting_identity_requirement() {
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		UUID admin = person("unlisted.admin", null);
		ReflectionTestUtils.setField(people.get(admin), "role", Profile.Role.ADMIN);
		var id = nomination("BD/BA-AP", "Customer Values");
		assertThatThrownBy(() -> useCase.submit(award, List.of(id), admin))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class);
		assertThat(ballot).isEmpty();
	}

	@Test
	void cross_award_batch_and_mismatched_withdrawal_are_rejected_before_any_write() {
		UUID firstAward = award;
		UUID first = nomination("BD/BA-AP", "Customer Values");
		award = UUID.randomUUID();
		UUID second = nomination("BD/BA-AP", "Customer Values");
		ballot.put(second, new IdeaVote(second, voter));
		assertThatThrownBy(() -> useCase.submit(List.of(first, second), voter)).isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> useCase.submit(firstAward, List.of(second), voter)).isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> useCase.deleteRecord(firstAward, second, voter)).isInstanceOf(IllegalArgumentException.class);
		assertThat(ballot).containsOnlyKeys(second);
		verify(votes, never()).save(any());
		verify(votes, never()).delete(any());
	}

	@Test
	void clear_all_rejects_unknown_user_without_deleting() {
		assertThatThrownBy(() -> useCase.clearAll(UUID.randomUUID()))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class);
		verify(votes, never()).deleteAll(anyIterable());
	}

	@ParameterizedTest
	@CsvSource({"0,0", "0,1", "0,2", "1,0", "1,1", "1,2", "2,0", "2,1", "2,2"})
	void accepts_all_optional_department_combinations_in_either_order(int own, int outside) {
		for (boolean ownFirst : List.of(true, false)) {
			ballot.clear();
			for (boolean sameDepartment : List.of(ownFirst, !ownFirst)) {
				for (int i = 0; i < (sameDepartment ? own : outside); i++)
					assertThat(useCase
							.execute(nomination(sameDepartment ? "BD/DPA-XYZ" : "BD/BA-AP", "Customer Values"), voter)
							.voted()).isTrue();
			}
			assertThat(ballot).hasSize(own + outside);
		}
	}
	@Test
	void accepts_two_outside_two_own_and_rejects_fifth() {
		assertThat(useCase.execute(nomination("BD/BA-AP", "Customer Values"), voter).voteCount()).isEqualTo(1);
		useCase.execute(nomination("BD/DPA-XYZ", "Customer Values"), voter);
		useCase.execute(nomination("BD/BA-OTHER", "Customer Values"), voter);
		useCase.execute(nomination("BD/DPA-ABC", "Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/BA-AP", "Customer Values"), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThat(ballot).hasSize(4);
	}
	@Test
	void rejects_third_own_vote_even_with_unused_outside_allowance() {
		useCase.execute(nomination("BD/DPA-XYZ", "Customer Values"), voter);
		useCase.execute(nomination("BD/DPA-SRE2", "Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter))
				.isInstanceOf(VoteIdeaUseCase.OwnDepartmentVoteLimitExceededException.class);
		assertThat(ballot).hasSize(2);
	}
	@Test
	void can_remove_outside_vote_without_removing_own_vote_first() {
		UUID outside = nomination("BD/BA-AP", "Customer Values"), own = nomination("BD/DPA-XYZ", "Customer Values");
		useCase.execute(outside, voter);
		useCase.execute(own, voter);
		assertThat(useCase.execute(outside, voter).voted()).isFalse();
		assertThat(ballot).containsOnlyKeys(own);
		assertThat(useCase.execute(own, voter).voteCount()).isZero();
		assertThat(ballot).isEmpty();
	}
	@Test
	void rejects_third_outside_vote_and_keeps_track_quotas_independent() {
		useCase.execute(nomination("BD/BA-AP", "Customer Values"), voter);
		useCase.execute(nomination("BD/ISA-SSP7", "Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/PTD-S2P3", "Customer Values"), voter))
				.isInstanceOf(IllegalArgumentException.class).hasMessageContaining("At most 2");
		useCase.execute(nomination("BD/DPA-XYZ", "Customer Values"), voter);
		useCase.execute(nomination("BD/DPA-SRE2", "Customer Values"), voter);
		useCase.execute(nomination("BD/BA-AP", "Collaboration"), voter);
		useCase.execute(nomination("BD/DPA-XYZ", "Collaboration"), voter);
		assertThat(ballot).hasSize(6);
	}
	@Test
	void tracks_compare_case_insensitively() {
		for (int i = 0; i < 4; i++)
			useCase.execute(nomination(i < 2 ? "BD/BA-AP" : "BD/DPA-XYZ", "Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/BA-AP", "customer values"), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
	}
	@Test
	void rejects_non_roster_admin_without_inventing_department() {
		UUID outsider = person("unmapped", null);
		people.get(outsider).changeRole(Profile.Role.ADMIN);
		assertThatThrownBy(() -> useCase.execute(nomination("BD/BA-AP", "Customer Values"), outsider))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class);
	}
	@Test
	void rejects_unknown_nominee_department() {
		assertThatThrownBy(() -> useCase.execute(nomination(null, "Customer Values"), voter))
				.isInstanceOf(VoteIdeaUseCase.ProjectDepartmentUnknownException.class);
	}
	@Test
	void uses_nominee_instead_of_nominator_or_supplied_department() {
		UUID target = nomination("BD/DPA-SRE3", "Customer Values"), nominee = person("bob.chen", "BD/BA-AP");
		nominations.get(target).update("Contribution", "Evidence", "Customer Values", List.of(), Idea.Status.SUBMITTED,
				null, null,
				"[{\"type\":\"nomination\",\"nomineeUserId\":\"" + nominee + "\",\"nomineeOrgCode\":\"BD/DPA\"}]");
		assertThat(useCase.execute(target, voter).voted()).isTrue();
	}
	@Test
	void serializes_mutations_before_reading_ballot() {
		UUID target = nomination("BD/BA-AP", "Customer Values");
		useCase.execute(target, voter);
		var ordered = inOrder(lock, profiles, votes);
		ordered.verify(lock).acquire(target);
		ordered.verify(profiles).findByIdForUpdate(voter);
		ordered.verify(votes).findByIdeaIdAndUserId(target, voter);
	}
	@Test
	void extracts_prefix_and_normalizes_names() {
		assertThat(VoteIdeaUseCase.departmentCode(" BD/DPA-SRE3 ")).isEqualTo("BD/DPA");
		assertThat(VoteIdeaUseCase.departmentCode("BD/BA-AP")).isEqualTo("BD/BA");
		assertThat(VoteIdeaUseCase.departmentCode("BD/RMO")).isEqualTo("BD/RMO");
		assertThat(VoteIdeaUseCase.normalizeIdentity("Mr. 朱一/ZHU Yi")).isEqualTo("yizhu");
	}
	@Test
	void repeated_vote_toggles_without_duplicate_and_can_be_added_again() {
		UUID target = nomination("BD/BA-AP", "Customer Values");
		assertThat(useCase.execute(target, voter).voted()).isTrue();
		assertThat(useCase.execute(target, voter).voted()).isFalse();
		assertThat(ballot).isEmpty();
		assertThat(useCase.execute(target, voter).voteCount()).isEqualTo(1);
		assertThat(ballot).hasSize(1);
	}

	@Test
	void independent_awards_do_not_share_quota() {
		for (int i = 0; i < 4; i++)
			useCase.execute(nomination(i < 2 ? "BD/BA-AP" : "BD/DPA-XYZ", "Customer Values"), voter);
		award = UUID.randomUUID();
		assertThat(useCase.execute(nomination("BD/BA-AP", "Customer Values"), voter).voted()).isTrue();
		assertThat(ballot).hasSize(5);
	}

	@Test
	void can_withdraw_both_outside_votes_from_a_full_ballot() {
		UUID outside = nomination("BD/BA-AP", "Customer Values");
		useCase.execute(outside, voter);
		UUID otherOutside = nomination("BD/BA-OTHER", "Customer Values");
		useCase.execute(otherOutside, voter);
		UUID own = nomination("BD/DPA-SRE2", "Customer Values");
		useCase.execute(own, voter);
		useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter);
		assertThat(useCase.execute(outside, voter).voted()).isFalse();
		assertThat(useCase.execute(otherOutside, voter).voted()).isFalse();
		assertThat(ballot).hasSize(2);
	}

	@Test
	void can_withdraw_votes_from_a_legacy_ballot_above_the_new_allowance() {
		for (int i = 0; i < 4; i++) {
			UUID id = nomination("BD/BA-AP", "Customer Values");
			ballot.put(id, new IdeaVote(id, voter));
		}
		for (UUID id : List.copyOf(ballot.keySet()))
			assertThat(useCase.execute(id, voter).voted()).isFalse();
		assertThat(ballot).isEmpty();
	}

	@Test
	void clear_track_only_removes_votes_in_selected_category() {
		UUID value = nomination("BD/BA-AP", "Customer Values");
		UUID collaboration = nomination("BD/BA-AP", "Collaboration");
		useCase.execute(value, voter);
		useCase.execute(collaboration, voter);
		useCase.clearTrack(award, voter, "Customer Values");
		verify(votes).deleteAll(argThat(selected -> {
			var ids = new ArrayList<UUID>();
			selected.forEach(vote -> ids.add(vote.getIdeaId()));
			return ids.equals(List.of(value));
		}));
	}

	@Test
	void throws_for_unknown_idea() {
		assertThatThrownBy(() -> useCase.execute(UUID.randomUUID(), voter))
				.isInstanceOf(VoteIdeaUseCase.IdeaNotFoundException.class);
	}

	@ParameterizedTest
	@NullSource
	@ValueSource(strings = {"BD/DPA-SRE2", "BD/BA-AP"})
	void allows_all_five_individual_votes_in_one_category_regardless_of_nominee_department(String department) {
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		for (int index = 0; index < 5; index++)
			useCase.submit(List.of(nomination(department, "Customer Values")), voter);
		assertThatThrownBy(() -> useCase.submit(List.of(nomination(department, "Innovation Breakthrough")), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThat(ballot).hasSize(5);
	}

	private UUID teamNomination(String track) {
		UUID id = nomination(null, track);
		ReflectionTestUtils.setField(nominations.get(id), "teamId", UUID.randomUUID());
		return id;
	}

	@Test
	void team_limit_groups_case_variants_and_legacy_tracks() {
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		for (int i = 0; i < 5; i++)
			useCase.execute(teamNomination("Customer Values"), voter);
		assertThatThrownBy(() -> useCase.execute(teamNomination("customer values"), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThatThrownBy(() -> useCase.execute(teamNomination("Digital Transformation"), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThat(useCase.execute(teamNomination("Innovation Breakthrough"), voter).voted()).isTrue();
	}

	@Test
	void can_withdraw_votes_from_a_full_individual_ballot_in_any_order() {
		when(campaigns.findDigitalPioneerCampaignId()).thenReturn(Optional.of(award));
		UUID outside = nomination("BD/BA-AP", "Customer Values");
		useCase.execute(outside, voter);
		UUID otherOutside = nomination("BD/BA-OTHER", "Customer Values");
		useCase.execute(otherOutside, voter);
		UUID own = nomination("BD/DPA-SRE2", "Customer Values");
		useCase.execute(own, voter);
		useCase.execute(nomination("BD/DPA-SRE3", "Customer Values"), voter);
		useCase.execute(nomination("BD/DPA-SRE3", "Innovation Breakthrough"), voter);
		assertThat(useCase.execute(outside, voter).voted()).isFalse();
		assertThat(useCase.execute(otherOutside, voter).voted()).isFalse();
		assertThat(ballot).hasSize(3);
	}
}
