package wtf.hackhub.application.award;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.NomineeDirectory;

import java.io.IOException;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

/**
 * Event-scoped ballots, completed committee evaluations and rankings for
 * configured awards.
 */
@Service
public class AwardEvaluations {
	private final JdbcTemplate db;
	private final AwardWorkflowAccess access;

	public AwardEvaluations(JdbcTemplate db, AwardWorkflowAccess access) {
		this.db = db;
		this.access = access;
	}

	public record Candidate(UUID id, String title, String nominationType, String trackId, String department,
			boolean voted, @JsonInclude(JsonInclude.Include.NON_NULL) Long voteCount) {
	}
	public record Evaluation(Candidate candidate, List<AwardDefinition.Criterion> criteria, List<Integer> scores,
			String comment, BigDecimal weightedTotal) {
	}
	public record Result(UUID id, String title, String nominationType, String trackId, String department, int scoreCount,
			BigDecimal averageScore, Integer rank, int voteCount) {
	}

	public record ScorerResult(UUID scorerId, String scorerName, List<Integer> scores, BigDecimal weightedTotal,
			String comment) {
	}

	public record ResultDetails(List<AwardDefinition.Criterion> criteria, List<ScorerResult> evaluations) {
	}

	private static final String CANDIDATES = """
			SELECT n.id, n.title, n.nomination_type, n.track_id, n.department, v.voter_id IS NOT NULL AS voted%s
			FROM award_nominations n
			LEFT JOIN award_votes v ON v.event_id=n.event_id AND v.nomination_id=n.id AND v.voter_id=?
			WHERE n.event_id=? AND n.status='approved' AND NOT n.deleted
			""";
	private static final String ORDER = " ORDER BY n.nomination_type, n.track_id, n.title, n.id";

	private static Candidate candidate(ResultSet rs) throws SQLException {
		return candidate(rs, null);
	}

	private static Candidate candidate(ResultSet rs, Long voteCount) throws SQLException {
		return new Candidate(rs.getObject("id", UUID.class), rs.getString("title"), rs.getString("nomination_type"),
				rs.getString("track_id"), rs.getString("department"), rs.getBoolean("voted"), voteCount);
	}

	public List<Candidate> candidates(UUID user, String slug, boolean onlyMine) {
		var event = access.event(user, slug);
		var member = access.member(event, user);
		if (member == null || !member.voter()) throw forbidden();
		if (!onlyMine) access.requireOpen(event, "voting");
		String mine = onlyMine ? " AND v.voter_id IS NOT NULL" : "";
		boolean showTotals = !onlyMine && Boolean.TRUE.equals(event.definition().showVoteTotals());
		String totalColumn = showTotals ? """
				, (SELECT coalesce(sum(ballot.weight),0) FROM award_votes ballot
				   WHERE ballot.event_id=n.event_id AND ballot.nomination_id=n.id) AS vote_count
				""" : "";
		return db.query(CANDIDATES.formatted(totalColumn) + mine + ORDER,
				(rs, i) -> candidate(rs, showTotals ? rs.getLong("vote_count") : null), user, event.id());
	}

	private Candidate approvedForUpdate(UUID user, UUID event, UUID nomination) {
		return db.query(CANDIDATES.formatted("") + " AND n.id=? FOR SHARE OF n", (rs, i) -> candidate(rs), user, event, nomination)
				.stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
	}

	private AwardWorkflowAccess.Member lockMember(AwardDirectory.Event event, UUID user) {
		if (event.canManage() || event.definition().usesSeparateVotingRoster()) {
			// A voting grant may have no employee membership row. Serialize the caller's quota per event.
			db.query("SELECT pg_advisory_xact_lock(hashtextextended(?::text || ':' || ?::text, 0))",
					(rs) -> null, event.id(), user);
			return access.member(event, user);
		}
		// Serialize one person's quota checks and any concurrent edits to their event
		// permissions.
		var member = access.member(event.id(), user);
		if (member == null) return null;
		var locked = db.queryForList(
				"SELECT member_key FROM award_event_members WHERE event_id=? AND member_key=? FOR UPDATE", UUID.class,
				event.id(), member.profileId());
		return locked.isEmpty() ? null : member;
	}

	record Quota(String poolKey, int limit, Integer departmentLimit, boolean withdrawal) {
	}

	static Quota quota(AwardDefinition d, Candidate n) {
		var byType = d.votingByType().get(n.nominationType());
		if (byType != null) {
			String key = "track".equals(byType.scope()) ? n.nominationType() + ":" + n.trackId() : n.nominationType();
			return new Quota(key, byType.limit(), null, byType.allowWithdrawal());
		}
		var shared = d.voting();
		if (shared == null)
			throw forbidden();
		String key = "combined".equals(d.poolMode()) ? n.trackId() : n.nominationType() + ":" + n.trackId();
		return new Quota(key, shared.votesPerPool(), shared.sameDepartmentLimit(), shared.allowWithdrawal());
	}

	static boolean sameDepartment(String voter, String nominee) {
		if (voter == null || voter.isBlank() || nominee == null || nominee.isBlank())
			throw bad("The department quota requires both departments to be configured.");
		// BD matches the business unit before the optional subdepartment suffix.
		return NomineeDirectory.departmentCode(voter).equalsIgnoreCase(NomineeDirectory.departmentCode(nominee));
	}

	/**
	 * Sets the desired vote state, so retrying the same request cannot toggle a
	 * ballot.
	 */
	@Transactional
	public void vote(UUID user, String slug, UUID nomination, boolean selected) {
		var event = access.eventForWrite(user, slug);
		var member = lockMember(event, user);
		if (member == null || !member.voter())
			throw forbidden();
		var candidate = approvedForUpdate(user, event.id(), nomination);
		access.requireOpen(event, "voting");
		var quota = quota(event.definition(), candidate);
		if (selected == candidate.voted())
			return;
		if (!selected) {
			if (!quota.withdrawal())
				throw forbidden();
			db.update("DELETE FROM award_votes WHERE event_id=? AND voter_id=? AND nomination_id=?", event.id(), user,
					nomination);
			return;
		}
		boolean same = quota.departmentLimit() != null && sameDepartment(member.department(), candidate.department());
		db.query("""
				SELECT count(*) AS used, count(*) FILTER (WHERE v.same_department) AS own
				FROM award_votes v JOIN award_nominations n ON n.event_id=v.event_id AND n.id=v.nomination_id
				WHERE v.event_id=? AND v.voter_id=? AND v.pool_key=? AND NOT n.deleted
				""", rs -> {
			rs.next();
			if (rs.getInt("used") >= quota.limit())
				throw conflict("Your voting quota for this pool is full.");
			if (same && rs.getInt("own") >= quota.departmentLimit())
				throw conflict("Your department quota for this pool is full.");
			return null;
		}, event.id(), user, quota.poolKey());
		db.update(
				"INSERT INTO award_votes(event_id,voter_id,nomination_id,pool_key,same_department,weight) VALUES (?,?,?,?,?,?)",
				event.id(), user, nomination, quota.poolKey(), same, member.voteWeight());
	}

	static List<AwardDefinition.Criterion> rubric(AwardDefinition d, Candidate candidate) {
		if (d.criteriaByType().isEmpty())
			return d.criteria();
		var tracks = d.criteriaByType().get(candidate.nominationType());
		return tracks == null ? List.of() : tracks.getOrDefault(candidate.trackId(), List.of());
	}

	public List<Evaluation> evaluations(UUID user, String slug) {
		var event = access.event(user, slug);
		if (!event.definition().allowsScoring()) throw forbidden();
		var member = access.member(event, user);
		if (member == null || !member.canScore(event.definition()))
			throw forbidden();
		access.requireOpen(event, "scoring");
		return db.query("""
				SELECT n.id,n.title,n.nomination_type,n.track_id,n.department,v.voter_id IS NOT NULL AS voted,
					e.scores,e.comment,e.weighted_total
				FROM award_nominations n
				LEFT JOIN award_evaluations e ON e.event_id=n.event_id AND e.nomination_id=n.id AND e.scorer_id=?
				LEFT JOIN award_votes v ON v.event_id=n.event_id AND v.nomination_id=n.id AND v.voter_id=?
				WHERE n.event_id=? AND n.status='approved' AND NOT n.deleted
				""" + ORDER, (rs, i) -> {
			var n = candidate(rs);
			var scores = rs.getArray("scores");
			return new Evaluation(n, rubric(event.definition(), n),
					scores == null ? null : List.of((Integer[]) scores.getArray()), rs.getString("comment"),
					rs.getBigDecimal("weighted_total"));
		}, user, user, event.id());
	}

	static BigDecimal total(List<AwardDefinition.Criterion> rubric, List<Integer> scores) {
		if (rubric.isEmpty())
			throw forbidden();
		if (scores == null || scores.size() != rubric.size())
			throw bad("Score every criterion.");
		int weighted = 0;
		for (int i = 0; i < rubric.size(); i++) {
			Integer score = scores.get(i);
			if (score == null || score < 1 || score > 10)
				throw bad("Each score must be an integer from 1 to 10.");
			weighted += score * rubric.get(i).weight();
		}
		return BigDecimal.valueOf(weighted, 2);
	}

	@Transactional
	public void score(UUID user, String slug, UUID nomination, List<Integer> scores, String comment) {
		var event = access.eventForWrite(user, slug);
		if (!event.definition().allowsScoring()) throw forbidden();
		var member = lockMember(event, user);
		if (member == null || !member.canScore(event.definition()))
			throw forbidden();
		var candidate = approvedForUpdate(user, event.id(), nomination);
		access.requireOpen(event, "scoring");
		var weighted = total(rubric(event.definition(), candidate), scores);
		db.update(
				"""
						INSERT INTO award_evaluations(event_id,nomination_id,scorer_id,scores,comment,weighted_total)
						VALUES (?,?,?,?,?,?) ON CONFLICT (event_id,nomination_id,scorer_id) DO UPDATE
						SET scores=EXCLUDED.scores, comment=EXCLUDED.comment, weighted_total=EXCLUDED.weighted_total, updated_at=now()
						WHERE (award_evaluations.scores,award_evaluations.comment) IS DISTINCT FROM (EXCLUDED.scores,EXCLUDED.comment)
						""",
				event.id(), nomination, user, new SqlArrayValue("integer", scores.toArray()),
				comment == null ? "" : comment, weighted);
	}

	public List<Result> results(UUID user, String slug) {
		var event = resultsEvent(user, slug);
		return db.query(
				"""
						WITH scores AS (
							SELECT nomination_id, count(*) AS score_count, round(avg(weighted_total),2) AS average_score
							FROM award_evaluations WHERE event_id=? GROUP BY nomination_id
						), ballots AS (
							SELECT nomination_id, sum(weight) AS vote_count FROM award_votes WHERE event_id=? GROUP BY nomination_id
						), candidates AS (
							SELECT n.id, n.title, n.nomination_type, n.track_id, n.department, s.score_count, s.average_score, b.vote_count,
								CASE WHEN ?='combined' THEN '' ELSE n.nomination_type END AS type_pool
							FROM award_nominations n LEFT JOIN scores s ON s.nomination_id=n.id
							LEFT JOIN ballots b ON b.nomination_id=n.id WHERE n.event_id=? AND n.status='approved' AND NOT n.deleted
						)
						SELECT id,title,nomination_type,track_id,department,score_count,average_score,vote_count,
							CASE WHEN ? THEN rank() OVER (PARTITION BY type_pool,track_id ORDER BY coalesce(vote_count,0) DESC)
							     WHEN average_score IS NOT NULL THEN rank() OVER (
							  PARTITION BY type_pool,track_id ORDER BY average_score DESC NULLS LAST) END AS place
						FROM candidates ORDER BY type_pool,track_id,place NULLS LAST,title,id
						""",
				(rs, i) -> new Result(rs.getObject("id", UUID.class), rs.getString("title"),
						rs.getString("nomination_type"), rs.getString("track_id"), rs.getString("department"), rs.getInt("score_count"),
						rs.getBigDecimal("average_score"), rs.getObject("place") == null ? null : rs.getInt("place"),
						rs.getInt("vote_count")),
				event.id(), event.id(), event.definition().poolMode(), event.id(), !event.definition().allowsScoring());
	}

	@Transactional(readOnly = true)
	public byte[] exportVotes(UUID user, String slug) throws IOException {
		return AwardVoteResultsWorkbook.export(db, resultsEvent(user, slug));
	}

	@Transactional(readOnly = true)
	public ResultDetails resultDetails(UUID user, String slug, UUID nomination) {
		var event = resultsEvent(user, slug);
		if (!event.definition().allowsScoring()) throw forbidden();
		var candidate = db.query("""
				SELECT id,title,nomination_type,track_id,department,false AS voted
				FROM award_nominations WHERE event_id=? AND id=? AND status='approved' AND NOT deleted
				""", (rs, i) -> candidate(rs), event.id(), nomination).stream().findFirst()
				.orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
		var evaluations = db.query("""
				SELECT e.scorer_id,p.name,e.scores,e.weighted_total,e.comment
				FROM award_evaluations e JOIN profiles p ON p.id=e.scorer_id
				WHERE e.event_id=? AND e.nomination_id=?
				ORDER BY p.name,e.scorer_id
				""", (rs, i) -> new ScorerResult(rs.getObject("scorer_id", UUID.class), rs.getString("name"),
				List.of((Integer[]) rs.getArray("scores").getArray()), rs.getBigDecimal("weighted_total"), rs.getString("comment")),
				event.id(), nomination);
		return new ResultDetails(rubric(event.definition(), candidate), evaluations);
	}

	private AwardDirectory.Event resultsEvent(UUID user, String slug) {
		var event = access.event(user, slug);
		if (!event.canManage()) throw forbidden();
		return event;
	}

	private static ResponseStatusException forbidden() {
		return new ResponseStatusException(HttpStatus.FORBIDDEN, "This action is not available to you for this event.");
	}
	private static ResponseStatusException bad(String message) {
		return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
	}
	private static ResponseStatusException conflict(String message) {
		return new ResponseStatusException(HttpStatus.CONFLICT, message);
	}
}
