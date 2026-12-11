package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AwardEvaluationsIT extends PostgresIntegrationTest {
	@Autowired
	AwardDirectory directory;
	@Autowired
	AwardEvaluations judging;
	@Autowired
	ConfiguredNominations nominations;
	@Autowired
	ObjectMapper json;

	private UUID person(String role) {
		var name = UUID.randomUUID().toString();
		return UUID.fromString(insertProfile(name + "@example.test", name, role));
	}

	private AwardDirectory.Event event(UUID admin, boolean closed, String settings) throws Exception {
		if (!directory.canCreate(admin)) grantAwardCreation(admin);
		String window = closed ? """
				{"opensAt":"2010-01-01T00:00:00Z","closesAt":"2011-01-01T00:00:00Z"}
				""" : """
				{"opensAt":"2000-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"}
				""";
		var def = json.readValue(
				"""
						{"title":{"en":"Evaluation test"},"organizer":"Local","timezone":"Asia/Shanghai","nominationType":"both",
						 "tracks":[{"id":"impact","name":{"en":"Impact"},"description":{"en":"Customer impact"}},
						           {"id":"delivery","name":{"en":"Delivery"},"description":{"en":"Project delivery"}}],
						 "windows":{"nomination":%s,"voting":%s,"scoring":%s},%s}
						"""
						.formatted(window, window, window, settings),
				AwardDefinition.class);
		var draft = directory.create(admin, "qa-" + UUID.randomUUID(), def);
		return directory.publish(admin, draft.slug(), 1);
	}

	private void grant(UUID event, UUID user, boolean vote, boolean score) {
		jdbc.update(
				"INSERT INTO award_event_members(event_id,profile_id,department,can_vote,can_score) VALUES (?,?,'BD/CTG-X',?,?)",
				event, user, vote, score);
	}

	private UUID nomination(UUID event, String type, String track, String status, String dept) {
		var id = UUID.randomUUID();
		nomination(event, id, type, track, status, dept);
		return id;
	}

	private void nomination(UUID event, UUID id, String type, String track, String status, String dept) {
		jdbc.update(
				"""
						INSERT INTO award_nominations(event_id,id,config_version,submitter_name,department,nomination_type,track_id,
						    title,answers,member_names,file_names,status,revision)
						VALUES (?,?,1,'Test nominee',?,?,?,'Test case','{}','{}','{}',?,1)
						""",
				event, id, dept, type, track, status);
	}

	private static final String SHARED = """
			"poolMode":"combined","voting":{"votesPerPool":2,"sameDepartmentLimit":1,"allowWithdrawal":false},
			"criteria":[{"label":"Evidence","weight":40},{"label":"Impact","weight":60}]
			""";
	private static final String SCOPED = """
			"poolMode":"separate","votingByType":{"individual":{"scope":"event","limit":1,"allowWithdrawal":true},
			"team":{"scope":"track","limit":1,"allowWithdrawal":true}},
			"criteria":[{"label":"Impact","weight":100}]
			""";

	private static void rejects(HttpStatus status, Runnable request) {
		assertThat(assertThrows(ResponseStatusException.class, request::run).getStatusCode()).isEqualTo(status);
	}

	@Test
	void browseOnlyExposesWeightedVoteTotalsForTheOptedInEvent() throws Exception {
		var owner = person("admin");
		var voter = person("participant");
		var event = event(owner, false, SCOPED + ",\"showVoteTotals\":true");
		var old = event(owner, false, SCOPED);
		var off = event(owner, false, SCOPED + ",\"showVoteTotals\":false");
		var nominee = nomination(event.id(), "team", "impact", "approved", "A");
		nomination(event.id(), "team", "delivery", "approved", "B");
		for (var edition : List.of(event, old, off)) {
			grant(edition.id(), voter, true, false);
			if (edition != event) nomination(edition.id(), nominee, "team", "impact", "approved", "A");
			judging.vote(voter, edition.slug(), nominee, true);
			jdbc.update("UPDATE award_votes SET weight=2 WHERE event_id=? AND nomination_id=?", edition.id(), nominee);
		}
		assertThat(judging.candidates(voter, event.slug(), false)).extracting(AwardEvaluations.Candidate::voteCount)
				.containsExactlyInAnyOrder(2L, 0L);
		for (var edition : List.of(old, off)) {
			var candidate = judging.candidates(voter, edition.slug(), false).getFirst();
			assertThat(json.valueToTree(candidate).has("voteCount")).isFalse();
		}
		assertThat(judging.candidates(voter, event.slug(), true).getFirst().voteCount()).isNull();
		judging.vote(voter, event.slug(), nominee, false);
		assertThat(judging.candidates(voter, event.slug(), false)).extracting(AwardEvaluations.Candidate::voteCount)
				.containsExactly(0L, 0L);
	}

	@Test
	void hodCanScoreApprovedNominationsWithoutCommitteeOrVotingGrants() throws Exception {
		var owner = person("admin");
		var head = person("participant");
		var otherHead = person("participant");
		var eventAdmin = person("participant");
		var event = event(owner, false, SCOPED);
		var other = event(owner, false, SCOPED);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,department,is_hod) VALUES (?,?,'BD/CTG-X',true)",
				event.id(), head);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,department,is_hod) VALUES (?,?,'BD/OTHER',true)",
				event.id(), otherHead);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,is_admin) VALUES (?,?,true)", event.id(), eventAdmin);
		var approved = nomination(event.id(), "team", "delivery", "approved", "");
		var pending = nomination(event.id(), "team", "impact", "pending", "");

		assertThat(judging.evaluations(head, event.slug())).extracting(e -> e.candidate().id()).containsExactly(approved);
		assertThat(judging.evaluations(otherHead, event.slug())).extracting(e -> e.candidate().id()).containsExactly(approved);
		assertThat(judging.evaluations(eventAdmin, event.slug())).extracting(e -> e.candidate().id()).containsExactly(approved);
		assertThat(nominations.detail(head, event.slug(), approved).id()).isEqualTo(approved);
		judging.score(head, event.slug(), approved, List.of(8), "HoD assessment");
		judging.score(owner, event.slug(), approved, List.of(6), "Admin assessment");
		judging.score(otherHead, event.slug(), approved, List.of(9), "Second HoD assessment");
		judging.score(eventAdmin, event.slug(), approved, List.of(7), "Delegated admin assessment");
		assertThat(judging.resultDetails(owner, event.slug(), approved).evaluations()).hasSize(4);
		rejects(HttpStatus.NOT_FOUND, () -> judging.score(head, event.slug(), pending, List.of(8), ""));
		rejects(HttpStatus.FORBIDDEN, () -> judging.evaluations(head, other.slug()));
		rejects(HttpStatus.FORBIDDEN, () -> judging.candidates(head, event.slug(), false));
		rejects(HttpStatus.FORBIDDEN, () -> judging.vote(head, event.slug(), approved, true));
		rejects(HttpStatus.FORBIDDEN, () -> judging.results(head, event.slug()));
	}

	@Test
	void showsApprovedNominationsWhenTheRubricIsMissingButRejectsRatings() throws Exception {
		var owner = person("participant");
		var event = event(owner, false, "\"poolMode\":\"separate\"");
		var approved = nomination(event.id(), "team", "delivery", "approved", "");
		nomination(event.id(), "team", "impact", "pending", "");
		assertThat(judging.evaluations(owner, event.slug())).singleElement().satisfies(sheet -> {
			assertThat(sheet.candidate().id()).isEqualTo(approved);
			assertThat(sheet.criteria()).isEmpty();
		});
		rejects(HttpStatus.FORBIDDEN, () -> judging.score(owner, event.slug(), approved, List.of(8), ""));
	}

	@Test
	void archivedNominationKeepsItsBallotAndScoreButReleasesTheActiveQuota() throws Exception {
		var owner = person("admin");
		var judge = person("participant");
		var event = event(owner, false, SCOPED);
		var other = event(owner, false, SCOPED);
		grant(event.id(), judge, true, true);
		var first = nomination(event.id(), "individual", "impact", "approved", "");
		var second = nomination(event.id(), "individual", "delivery", "approved", "");
		judging.vote(judge, event.slug(), first, true);
		judging.score(judge, event.slug(), first, List.of(8), "Archived score");
		rejects(HttpStatus.FORBIDDEN, () -> nominations.softDelete(judge, event.slug(), first));
		rejects(HttpStatus.NOT_FOUND, () -> nominations.softDelete(owner, other.slug(), first));
		nominations.softDelete(owner, event.slug(), first);
		nominations.softDelete(owner, event.slug(), first);
		assertThat(nominations.manage(owner, event.slug())).filteredOn(row -> row.id().equals(first)).singleElement()
				.satisfies(row -> {
					assertThat(row.deleted()).isTrue();
					assertThat(row.deleteBy()).endsWith("@example.test");
					assertThat(row.status()).isEqualTo("approved");
				});
		assertThat(judging.candidates(judge, event.slug(), true)).isEmpty();
		assertThat(judging.evaluations(judge, event.slug())).extracting(row -> row.candidate().id()).containsExactly(second);
		assertThat(judging.results(owner, event.slug())).extracting(AwardEvaluations.Result::id).containsExactly(second);
		rejects(HttpStatus.NOT_FOUND, () -> judging.resultDetails(owner, event.slug(), first));
		judging.vote(judge, event.slug(), second, true);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_votes WHERE event_id=? AND nomination_id=?",
				Integer.class, event.id(), first)).isEqualTo(1);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_evaluations WHERE event_id=? AND nomination_id=?",
				Integer.class, event.id(), first)).isEqualTo(1);
	}

	@Test
	void assignmentApprovalEventAndWindowAreCheckedByTheService() throws Exception {
		var owner = person("admin");
		var voter = person("participant");
		var scorer = person("participant");
		var event = event(owner, false, SCOPED);
		var other = event(owner, false, SCOPED);
		grant(event.id(), voter, true, false);
		grant(event.id(), scorer, false, true);
		var approved = nomination(event.id(), "team", "impact", "approved", "BD/X");
		var pending = nomination(event.id(), "individual", "impact", "pending", "BD/X");
		var cross = nomination(other.id(), "team", "impact", "approved", "BD/X");
		assertThat(judging.candidates(voter, event.slug(), false)).extracting(AwardEvaluations.Candidate::id)
				.containsExactly(approved);
		rejects(HttpStatus.NOT_FOUND, () -> judging.vote(voter, event.slug(), pending, true));
		rejects(HttpStatus.NOT_FOUND, () -> judging.vote(voter, event.slug(), cross, true));
		rejects(HttpStatus.NOT_FOUND, () -> judging.score(scorer, event.slug(), cross, List.of(7), ""));
		rejects(HttpStatus.FORBIDDEN, () -> judging.vote(voter, other.slug(), cross, true));
		judging.vote(owner, event.slug(), approved, true);
		assertThat(judging.candidates(owner, event.slug(), true)).hasSize(1);
		rejects(HttpStatus.FORBIDDEN, () -> judging.results(voter, event.slug()));
		rejects(HttpStatus.FORBIDDEN, () -> judging.resultDetails(voter, event.slug(), approved));
		rejects(HttpStatus.FORBIDDEN, () -> judging.results(scorer, event.slug()));
		rejects(HttpStatus.FORBIDDEN, () -> judging.resultDetails(scorer, event.slug(), approved));
		rejects(HttpStatus.NOT_FOUND, () -> judging.resultDetails(owner, event.slug(), pending));
		rejects(HttpStatus.NOT_FOUND, () -> judging.resultDetails(owner, event.slug(), cross));
		judging.score(scorer, event.slug(), approved, List.of(8), "Evidence verified");
		var details = judging.resultDetails(owner, event.slug(), approved);
		assertThat(details.criteria()).containsExactly(new AwardDefinition.Criterion("Impact", 100));
		assertThat(details.evaluations()).singleElement().satisfies(rating -> {
			assertThat(rating.scorerId()).isEqualTo(scorer);
			assertThat(rating.scorerName()).isNotBlank();
			assertThat(rating.scores()).containsExactly(8);
			assertThat(rating.weightedTotal()).isEqualByComparingTo("8.00");
			assertThat(rating.comment()).isEqualTo("Evidence verified");
		});
		judging.score(owner, event.slug(), approved, List.of(8), "");
		assertThat(judging.resultDetails(owner, event.slug(), approved).evaluations()).hasSize(2);
		var closed = event(owner, true, SCOPED);
		grant(closed.id(), voter, true, true);
		var old = nomination(closed.id(), "team", "impact", "approved", "BD/X");
		rejects(HttpStatus.CONFLICT, () -> judging.vote(voter, closed.slug(), old, true));
		rejects(HttpStatus.CONFLICT, () -> judging.score(voter, closed.slug(), old, List.of(8), ""));
		rejects(HttpStatus.CONFLICT, () -> judging.candidates(voter, closed.slug(), false));
		rejects(HttpStatus.CONFLICT, () -> judging.evaluations(voter, closed.slug()));
		grant(closed.id(), owner, true, true);
		judging.vote(owner, closed.slug(), old, true);
		judging.score(owner, closed.slug(), old, List.of(8), "");
		assertThat(judging.candidates(owner, closed.slug(), true)).hasSize(1);
		assertThat(judging.evaluations(owner, closed.slug())).extracting(AwardEvaluations.Evaluation::scores).containsExactly(List.of(8));
	}

	@Test
	void combinedPoolCapAndDepartmentLimitApplyAcrossTypesAndPreventWithdrawal() throws Exception {
		var owner = person("admin");
		var voter = person("participant");
		var e = event(owner, false, SHARED);
		grant(e.id(), voter, true, false);
		var same1 = nomination(e.id(), "team", "impact", "approved", "BD/CTG-L1");
		var same2 = nomination(e.id(), "individual", "impact", "approved", "bd/ctg-L2");
		var away = nomination(e.id(), "individual", "impact", "approved", "BD/OPS");
		var away2 = nomination(e.id(), "individual", "impact", "approved", "BD/OPS");
		judging.vote(voter, e.slug(), same1, true);
		judging.vote(voter, e.slug(), same1, true);
		rejects(HttpStatus.CONFLICT, () -> judging.vote(voter, e.slug(), same2, true));
		judging.vote(voter, e.slug(), away, true);
		rejects(HttpStatus.CONFLICT, () -> judging.vote(voter, e.slug(), away2, true));
		rejects(HttpStatus.FORBIDDEN, () -> judging.vote(voter, e.slug(), same1, false));
		assertThat(judging.candidates(voter, e.slug(), true)).hasSize(2);
	}

	@Test
	void identicalNominationAndVoterIdsInTwoEventsKeepTheirQuotasWithdrawalsAndTotalsSeparate() throws Exception {
		var owner = person("admin");
		var voter = person("participant");
		var first = event(owner, false, SHARED);
		var second = event(owner, false, """
				"poolMode":"combined","voting":{"votesPerPool":1,"allowWithdrawal":true},
				"criteria":[{"label":"Impact","weight":100}]
				""");
		grant(first.id(), voter, true, false);
		grant(second.id(), voter, true, false);
		var sharedId = nomination(first.id(), "team", "impact", "approved", "BD/OPS");
		nomination(second.id(), sharedId, "team", "impact", "approved", "BD/OPS");
		var firstExtra = nomination(first.id(), "individual", "impact", "approved", "BD/OPS");
		var secondExtra = nomination(second.id(), "individual", "impact", "approved", "BD/OPS");

		judging.vote(voter, first.slug(), sharedId, true);
		assertThat(judging.candidates(voter, second.slug(), true)).isEmpty();
		judging.vote(voter, second.slug(), sharedId, true);
		rejects(HttpStatus.CONFLICT, () -> judging.vote(voter, second.slug(), secondExtra, true));
		judging.vote(voter, first.slug(), firstExtra, true);
		rejects(HttpStatus.FORBIDDEN, () -> judging.vote(voter, first.slug(), sharedId, false));
		rejects(HttpStatus.NOT_FOUND, () -> judging.vote(voter, second.slug(), firstExtra, false));
		judging.vote(voter, second.slug(), sharedId, false);
		judging.vote(voter, second.slug(), secondExtra, true);

		assertThat(judging.candidates(voter, first.slug(), true)).extracting(AwardEvaluations.Candidate::id)
				.containsExactlyInAnyOrder(sharedId, firstExtra);
		assertThat(judging.candidates(voter, second.slug(), true)).extracting(AwardEvaluations.Candidate::id)
				.containsExactly(secondExtra);
		assertThat(judging.results(owner, first.slug())).filteredOn(row -> row.id().equals(sharedId))
				.extracting(AwardEvaluations.Result::voteCount).containsExactly(1);
		assertThat(judging.results(owner, second.slug())).filteredOn(row -> row.id().equals(sharedId))
				.extracting(AwardEvaluations.Result::voteCount).containsExactly(0);
	}

	@Test
	void concurrentLastBallotsCannotExceedATypeWideQuotaAndRetriesAreIdempotent() throws Exception {
		var owner = person("admin");
		var voter = person("participant");
		var e = event(owner, false, SCOPED);
		grant(e.id(), voter, true, false);
		var a = nomination(e.id(), "individual", "impact", "approved", "");
		var b = nomination(e.id(), "individual", "delivery", "approved", "");
		var start = new CountDownLatch(1);
		try (var pool = Executors.newFixedThreadPool(2)) {
			List<Callable<Boolean>> tasks = List.of(a, b).stream().<Callable<Boolean>>map(id -> () -> {
				start.await(5, TimeUnit.SECONDS);
				try {
					judging.vote(voter, e.slug(), id, true);
					return true;
				} catch (ResponseStatusException ex) {
					assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
					return false;
				}
			}).toList();
			var first = pool.submit(tasks.get(0));
			var second = pool.submit(tasks.get(1));
			start.countDown();
			assertThat(List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
					.containsExactlyInAnyOrder(true, false);
		}
		var used = judging.candidates(voter, e.slug(), true);
		assertThat(used).hasSize(1);
		var winner = used.getFirst().id();
		judging.vote(voter, e.slug(), winner, true);
		judging.vote(voter, e.slug(), winner, false);
		judging.vote(voter, e.slug(), winner, false);
		assertThat(judging.candidates(voter, e.slug(), true)).isEmpty();
		judging.vote(voter, e.slug(), nomination(e.id(), "team", "impact", "approved", ""), true);
		judging.vote(voter, e.slug(), nomination(e.id(), "team", "delivery", "approved", ""), true);
		assertThat(judging.candidates(voter, e.slug(), true)).hasSize(2);
	}

	@Test
	void separateRankingsUseTheTypeAndTrackAndVotingAllowsTheSubmitter() throws Exception {
		var admin = person("admin");
		var judge = person("participant");
		var e = event(admin, false, SCOPED);
		grant(e.id(), judge, true, true);
		var first = nomination(e.id(), "team", "impact", "approved", "BD/IT");
		var second = nomination(e.id(), "team", "impact", "approved", "BD/IT");
		var own = nomination(e.id(), "individual", "impact", "approved", "BD/IT");
		var delivery = nomination(e.id(), "team", "delivery", "approved", "BD/IT");
		jdbc.update("UPDATE award_nominations SET submitter_id=? WHERE event_id=? AND id=?", judge, e.id(), own);
		judging.vote(judge, e.slug(), own, true);
		assertThat(judging.candidates(judge, e.slug(), true)).extracting(AwardEvaluations.Candidate::id)
				.containsExactly(own);
		judging.score(judge, e.slug(), first, List.of(10), "");
		judging.score(judge, e.slug(), second, List.of(8), "");
		judging.score(judge, e.slug(), own, List.of(4), "");
		assertThat(judging.evaluations(judge, e.slug())).hasSize(4)
				.allSatisfy(sheet -> assertThat(sheet.criteria()).containsExactly(new AwardDefinition.Criterion("Impact", 100)));
		judging.score(judge, e.slug(), delivery, List.of(7), "");
		var rows = judging.results(admin, e.slug());
		assertThat(rows).filteredOn(row -> row.id().equals(first) || row.id().equals(own))
				.extracting(AwardEvaluations.Result::rank).containsExactly(1, 1);
		assertThat(rows).filteredOn(row -> row.id().equals(second)).extracting(AwardEvaluations.Result::rank)
				.containsExactly(2);
	}

	@Test
	void completeEvaluationsAreReplacedPerScorerAndTiesIgnoreVoteCounts() throws Exception {
		var admin = person("admin");
		var judge = person("participant");
		var other = person("participant");
		var e = event(admin, false, SHARED);
		grant(e.id(), judge, true, true);
		grant(e.id(), other, false, true);
		var a = nomination(e.id(), "team", "impact", "approved", "BD/IT");
		var b = nomination(e.id(), "individual", "impact", "approved", "BD/IT");
		var c = nomination(e.id(), "individual", "impact", "approved", "BD/IT");
		var unrated = nomination(e.id(), "team", "impact", "approved", "BD/IT");
		judging.score(judge, e.slug(), a, List.of(1, 1), "first");
		rejects(HttpStatus.BAD_REQUEST, () -> judging.score(judge, e.slug(), a, List.of(10), "incomplete"));
		judging.score(judge, e.slug(), a, List.of(10, 5), "updated");
		judging.score(judge, e.slug(), a, List.of(10, 5), "updated");
		judging.score(other, e.slug(), a, List.of(8, 8), "independent");
		judging.score(judge, e.slug(), b, List.of(6, 8), "b");
		judging.score(other, e.slug(), b, List.of(6, 9), "b2");
		judging.score(judge, e.slug(), c, List.of(5, 5), "c");
		judging.vote(judge, e.slug(), b, true);
		var mine = judging.evaluations(judge, e.slug()).stream().filter(x -> x.candidate().id().equals(a)).findFirst()
				.orElseThrow();
		assertThat(mine.scores()).containsExactly(10, 5);
		assertThat(mine.comment()).isEqualTo("updated");
		assertThat(mine.weightedTotal()).isEqualByComparingTo("7.00");
		var results = judging.results(admin, e.slug());
		assertThat(results).extracting(AwardEvaluations.Result::rank).containsExactly(1, 1, 3, null);
		assertThat(results.stream().filter(r -> r.id().equals(a)).findFirst().orElseThrow().averageScore())
				.isEqualByComparingTo("7.50");
		assertThat(results.stream().filter(r -> r.id().equals(b)).findFirst().orElseThrow().voteCount()).isEqualTo(1);
		assertThat(results.stream().filter(r -> r.id().equals(unrated)).findFirst().orElseThrow().averageScore())
				.isNull();
	}
}
