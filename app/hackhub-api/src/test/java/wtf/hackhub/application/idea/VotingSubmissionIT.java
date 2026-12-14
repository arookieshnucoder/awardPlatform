package wtf.hackhub.application.idea;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.security.test.context.support.WithMockUser;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@WithMockUser(roles = "ADMIN")
@Import(BdVotingTestClock.class)
class VotingSubmissionIT extends PostgresIntegrationTest {
	private static final List<String> CATEGORIES = List.of("Customer Values", "Innovation Breakthrough",
			"Collaboration to Win");

	@Autowired
	VoteIdeaUseCase votes;

	UUID participant(String org) {
		String name = "votingfixture" + UUID.randomUUID().toString().replace("-", "");
		UUID id = UUID.fromString(insertProfile(name + "@fixture.test", name, "participant"));
		jdbc.update(
				"INSERT INTO voting_participants(personnel_number,organizational_unit,display_name,normalized_name) VALUES (?,?,?,?)",
				id.toString(), org, name, name);
		return id;
	}

	UUID award(UUID owner) {
		return jdbc.queryForObject(
				"INSERT INTO hackathons(title,description,start_date,end_date,created_by,registration_key,allowed_participants) VALUES ('Voting test','Evidence',now(),now()+interval '1 day',?,gen_random_uuid()::text,100) RETURNING id",
				UUID.class, owner);
	}

	UUID idea(UUID award, UUID owner) {
		return idea(award, owner, CATEGORIES.getFirst());
	}

	UUID idea(UUID award, UUID owner, String category) {
		return jdbc.queryForObject(
				"INSERT INTO ideas(title,description,hackathon_id,created_by,category) VALUES ('Case','Evidence',?,?,?) RETURNING id",
				UUID.class, award, owner, category);
	}

	@Test
	void account_department_cannot_bypass_roster_membership_for_single_or_batch_votes() {
		UUID outsider = UUID.fromString(insertProfile("unlisted@fixture.test", "Unlisted Employee", "participant"));
		jdbc.update("UPDATE profiles SET org_code='BD/DPA-SRE3' WHERE id=?", outsider);
		UUID owner = participant("BD/BA-AP"), campaign = award(owner);
		UUID individual = idea(campaign, owner), team = teamIdea(campaign, owner);
		assertThatThrownBy(() -> votes.execute(individual, outsider))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class)
				.hasMessage("Only folks from the BD department can vote.");
		assertThatThrownBy(() -> votes.submit(List.of(individual, team), outsider))
				.isInstanceOf(VoteIdeaUseCase.ParticipantNotEligibleException.class);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, outsider))
				.isZero();
		assertThat(jdbc.queryForObject("SELECT sum(votes) FROM ideas WHERE hackathon_id=?", Integer.class, campaign))
				.isZero();
	}

	@Test
	void admin_with_resolved_voter_profile_can_vote_without_roster_membership() {
		UUID admin = UUID.fromString(insertProfile("unlisted-admin@fixture.test", "Unlisted Admin", "admin"));
		jdbc.update("UPDATE profiles SET org_code='BD/DPA-SRE3' WHERE id=?", admin);
		UUID campaign = award(admin), individual = idea(campaign, admin), team = teamIdea(campaign, admin);
		votes.submit(List.of(individual, team), admin);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, admin))
				.isEqualTo(2);
	}

	@Test
	void failed_batch_rolls_back_every_vote_and_counter() {
		UUID voter = participant("BD/DPA-SRE3");
		UUID award = award(voter);
		bindDigitalPioneerCampaign(award);
		List<UUID> ids = IntStream.range(0, 6).mapToObj(i -> idea(award, voter)).toList();
		assertThatThrownBy(() -> votes.submit(ids, voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, voter))
				.isZero();
		assertThat(jdbc.queryForObject("SELECT sum(votes) FROM ideas WHERE hackathon_id=?", Integer.class, award))
				.isZero();
	}

	@Test
	void submitted_records_persist_and_deletion_preserves_other_voters() {
		UUID voter = participant("BD/DPA-SRE3"), other = participant("BD/BA-AP");
		UUID award = award(voter), first = idea(award, voter), second = idea(award, other);
		votes.submit(List.of(first, second), voter);
		votes.submit(List.of(first, second), voter);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, voter))
				.isEqualTo(2);
		jdbc.update("INSERT INTO idea_votes(idea_id,user_id) VALUES (?,?)", first, other);
		votes.deleteRecord(first, voter);
		votes.deleteRecord(first, voter);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=? AND idea_id=?", Integer.class,
				voter, first)).isZero();
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=? AND idea_id=?", Integer.class,
				other, first)).isOne();
		assertThat(jdbc.queryForObject("SELECT votes FROM ideas WHERE id=?", Integer.class, first)).isOne();
		votes.submit(List.of(first), voter);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, voter))
				.isEqualTo(2);
	}
	UUID teamIdea(UUID award, UUID owner) {
		return teamIdea(award, owner, CATEGORIES.getFirst());
	}

	UUID teamIdea(UUID award, UUID owner, String category) {
		UUID team = jdbc.queryForObject(
				"INSERT INTO teams(name,description,hackathon_id,created_by) VALUES (gen_random_uuid()::text,'TEST',?,?) RETURNING id",
				UUID.class, award, owner);
		UUID id = idea(award, owner, category);
		jdbc.update("UPDATE ideas SET team_id=? WHERE id=?", team, id);
		return id;
	}
	@Test
	void team_can_cast_five_per_category_and_individual_votes_use_a_separate_allowance() {
		UUID voter = participant("BD/DPA-SRE3"), award = award(voter);
		bindDigitalPioneerCampaign(award);
		for (String category : CATEGORIES) {
			var teamIds = IntStream.range(0, 5).mapToObj(i -> teamIdea(award, voter, category)).toList();
			votes.submit(teamIds, voter);
			votes.submit(teamIds, voter);
			UUID sixth = teamIdea(award, voter, category);
			assertThatThrownBy(() -> votes.submit(List.of(sixth), voter))
					.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class).hasMessageContaining("This Team category");
		}
		assertBallotSizeAndCounters(voter, award, 15);
		var individualIds = IntStream.range(0, 5).mapToObj(i -> idea(award, voter)).toList();
		votes.submit(individualIds, voter);
		assertBallotSizeAndCounters(voter, award, 20);
	}

	@Test
	void linked_digital_pioneer_and_a_second_legacy_award_keep_independent_ballots() throws Exception {
		UUID voter = UUID.fromString(insertProfile("award-scope@fixture.test", "Award Voter", "admin"));
		jdbc.update("UPDATE profiles SET org_code='BD/DPA-SRE3' WHERE id=?", voter);
		UUID bd = award(voter), other = award(voter);
		bindDigitalPioneerCampaign(null);
		UUID existing = idea(bd, voter);
		jdbc.update("INSERT INTO idea_votes(idea_id,user_id) VALUES (?,?)", existing, voter);
		jdbc.update("UPDATE hackathons SET title='2026 Digital Pioneer Award' WHERE id IN (?,?)", bd, other);
		jdbc.update("UPDATE hackathons SET description='Recognizing contributions in Customer Values, Innovation Breakthrough, and Collaboration to Win.' WHERE id=?", bd);
		jdbc.execute(new ClassPathResource("db/migration/V036__link_digital_pioneer_voting_campaign.sql").getContentAsString(StandardCharsets.UTF_8));
		assertThat(jdbc.queryForObject("SELECT legacy_hackathon_id FROM award_events WHERE slug='bdcn-digital-pioneer-2026'", UUID.class)).isEqualTo(bd);
		assertBallotSizeAndCounters(voter, bd, 1);
		for (int i = 0; i < 5; i++) {
			UUID individual = i == 0 ? existing : idea(bd, voter, CATEGORIES.get(i % 3));
			votes.submit(bd, List.of(individual, teamIdea(bd, voter)), voter);
		}
		assertThatThrownBy(() -> votes.submit(bd, List.of(idea(bd, voter)), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThatThrownBy(() -> votes.execute(teamIdea(bd, voter), voter)).isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		UUID otherTeamTrack = teamIdea(bd, voter);
		jdbc.update("UPDATE ideas SET category='Collaboration to Win' WHERE id=?", otherTeamTrack);
		votes.execute(otherTeamTrack, voter);

		UUID otherTeam = teamIdea(other, voter);
		votes.submit(other, List.of(otherTeam, teamIdea(other, voter), teamIdea(other, voter)), voter);
		assertThatThrownBy(() -> votes.execute(teamIdea(other, voter), voter)).isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class);
		assertThatThrownBy(() -> votes.submit(bd, List.of(otherTeam), voter)).isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> votes.deleteRecord(bd, otherTeam, voter)).isInstanceOf(IllegalArgumentException.class);
		votes.clearAll(other, voter);
		assertThat(jdbc.queryForList("SELECT DISTINCT i.hackathon_id FROM idea_votes v JOIN ideas i ON i.id=v.idea_id WHERE user_id=?", UUID.class, voter))
				.containsExactly(bd);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, voter)).isEqualTo(11);
	}

	@Test
	void edited_description_can_be_linked_without_touching_the_legacy_award() throws Exception {
		UUID voter = participant("BD/DPA-SRE3"), bd = award(voter), duplicate = award(voter);
		bindDigitalPioneerCampaign(null);
		UUID existing = idea(bd, voter);
		jdbc.update("INSERT INTO idea_votes(idea_id,user_id) VALUES (?,?)", existing, voter);
		jdbc.update("UPDATE hackathons SET title='2026 Digital Pioneer Award' WHERE id IN (?,?)", bd, duplicate);
		jdbc.update("UPDATE hackathons SET description='Description edited for production',status='open' WHERE id=?", bd);
		String binding = "SELECT legacy_hackathon_id FROM award_events WHERE slug='bdcn-digital-pioneer-2026'";
		String fallback = new ClassPathResource("db/migration/V041__link_bd_campaign_with_edited_description.sql")
				.getContentAsString(StandardCharsets.UTF_8);

		jdbc.execute(fallback);
		assertThat(jdbc.queryForObject(binding, UUID.class)).isNull();
		jdbc.update("UPDATE hackathons SET title='Another award' WHERE id=?", duplicate);
		jdbc.execute(fallback);
		jdbc.execute(fallback);
		assertThat(jdbc.queryForObject(binding, UUID.class)).isEqualTo(bd);
		assertThat(jdbc.queryForObject("SELECT description FROM hackathons WHERE id=?", String.class, bd))
				.isEqualTo("Description edited for production");
		assertThat(jdbc.queryForObject("SELECT status FROM hackathons WHERE id=?", String.class, bd)).isEqualTo("open");
		assertBallotSizeAndCounters(voter, bd, 1);

		bindDigitalPioneerCampaign(duplicate);
		jdbc.execute(fallback);
		assertThat(jdbc.queryForObject(binding, UUID.class)).isEqualTo(duplicate);
	}

	@Test
	void individual_limit_blocks_the_sixth_vote_across_categories_and_retries_are_safe() {
		UUID voter = participant("BD/DPA-SRE3"), award = award(voter);
		bindDigitalPioneerCampaign(award);
		var ids = IntStream.range(0, 6).mapToObj(i -> idea(award, voter, CATEGORIES.get(i % 3))).toList();
		votes.submit(ids.subList(0, 4), voter);
		assertThatThrownBy(() -> votes.submit(ids.subList(4, 6), voter))
				.isInstanceOf(VoteIdeaUseCase.VoteLimitExceededException.class).hasMessageContaining("three Individual categories");
		assertBallotSizeAndCounters(voter, award, 4);
		votes.submit(List.of(ids.get(4), ids.get(4)), voter);
		votes.submit(ids.subList(0, 5), voter);
		assertBallotSizeAndCounters(voter, award, 5);

		votes.deleteRecord(ids.getFirst(), voter);
		votes.deleteRecord(ids.getFirst(), voter);
		assertBallotSizeAndCounters(voter, award, 4);
		votes.submit(List.of(ids.getLast()), voter);
		votes.submit(List.of(ids.getLast()), voter);
		assertBallotSizeAndCounters(voter, award, 5);
	}

	@ParameterizedTest
	@ValueSource(booleans = {true, false})
	void concurrent_submissions_cannot_exceed_the_applicable_five_vote_limit(boolean team) throws Exception {
		UUID voter = participant("BD/DPA-SRE3"), award = award(voter);
		bindDigitalPioneerCampaign(award);
		var ids = IntStream.range(0, 6)
				.mapToObj(i -> team ? teamIdea(award, voter) : idea(award, voter, CATEGORIES.get(i % 3))).toList();
		try (var pool = java.util.concurrent.Executors.newFixedThreadPool(6)) {
			var start = new java.util.concurrent.CountDownLatch(1);
			var futures = ids.stream().map(id -> pool.submit(() -> {
				start.await();
				try {
					votes.submit(List.of(id), voter);
					return true;
				} catch (VoteIdeaUseCase.VoteLimitExceededException ex) {
					return false;
				}
			})).toList();
			start.countDown();
			int ok = 0;
			for (var f : futures)
				if (f.get(20, java.util.concurrent.TimeUnit.SECONDS))
					ok++;
			assertThat(ok).isEqualTo(5);
		}
		assertBallotSizeAndCounters(voter, award, 5);
	}

	private void assertBallotSizeAndCounters(UUID voter, UUID award, int expected) {
		assertThat(jdbc.queryForObject("SELECT count(*) FROM idea_votes WHERE user_id=?", Integer.class, voter))
				.isEqualTo(expected);
		assertThat(jdbc.queryForObject("SELECT sum(votes) FROM ideas WHERE hackathon_id=?", Integer.class, award))
				.isEqualTo(expected);
	}

}
