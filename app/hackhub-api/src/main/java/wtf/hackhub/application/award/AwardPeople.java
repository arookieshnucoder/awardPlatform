package wtf.hackhub.application.award;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

@Service
public class AwardPeople {
	private static final int PAGE_SIZE = 10;

	// Link workbook entries exactly as the workflow does. Unlinked entries keep their own row.
	private static final String DIRECTORY = AwardWorkflowAccess.VERIFIED + """
			, members AS (SELECT * FROM award_event_members WHERE event_id=?),
			people AS (
			  SELECT p.id AS row_id, p.id AS profile_id, p.name, p.email, p.created_at,
			    coalesce(nullif(btrim(i.department), ''), nullif(btrim(m.department), ''), v.department, btrim(p.org_code), '') AS department,
			    coalesce(p.id=e.owner_profile_id, false) AS owner, (i.member_key IS NOT NULL OR nt_head.member_key IS NOT NULL) AS imported,
			    m.hod_id, coalesce(h.roster_name,hp.name,'') AS hod_name,
			    CASE WHEN i.is_hod THEN i.member_key WHEN nt_head.is_hod THEN nt_head.member_key WHEN m.is_hod THEN m.member_key END AS hod_key,
			    coalesce(m.can_nominate,false) nominee, coalesce(m.can_vote,false) voter,
			    coalesce(m.can_score,false) scorer, coalesce(m.is_hod,false) hod, coalesce(m.is_admin,false) admin,
			    coalesce(i.can_nominate,false) roster_nominee, coalesce(i.can_vote,false) roster_voter,
			    (coalesce(i.is_hod,false) OR coalesce(nt_head.is_hod,false)) roster_hod
			  FROM profiles p JOIN award_events e ON e.id=?
			  LEFT JOIN verified v ON v.profile_id=p.id
			  LEFT JOIN members i ON i.roster_email=v.email
			  LEFT JOIN members nt_head ON nt_head.nt=v.nt
			  LEFT JOIN members m ON m.profile_id=p.id
			  LEFT JOIN members h ON h.member_key=m.hod_id
			  LEFT JOIN profiles hp ON hp.id=h.profile_id
			  UNION ALL
			  SELECT i.member_key, null, i.roster_name, coalesce(i.roster_email, i.nt, ''), null, btrim(i.department),
			    false, true, null, '', CASE WHEN i.is_hod THEN i.member_key END,
			    false, false, false, false, false, i.can_nominate, i.can_vote, i.is_hod
			  FROM members i
			  WHERE i.roster_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM verified v WHERE v.email=i.roster_email OR v.nt=i.nt)
			)
			""";

	private static final String FILTERS = """
			FROM people WHERE position(lower(?) in lower(concat_ws(' ', name, email, department))) > 0
			  AND position(lower(?) in lower(department)) > 0
			""";
	private static final String ANY_GRANT = "(owner OR admin OR nominee OR voter OR scorer OR hod "
			+ "OR roster_nominee OR roster_voter OR roster_hod)";

	private final JdbcTemplate db;
	private final AwardWorkflowAccess access;

	public AwardPeople(JdbcTemplate db, AwardWorkflowAccess access) {
		this.db = db;
		this.access = access;
	}

	public record Grants(boolean nominee, boolean voter, boolean scorer, boolean hod, boolean eventAdmin) {}

	public record Entry(UUID id, UUID profileId, String name, String email, OffsetDateTime createdAt, String department, boolean owner,
			boolean imported, UUID hodId, String hodName, UUID hodKey, Grants assigned, Grants workbook) {}

	public record Page(List<Entry> content, int page, int pageSize, long total) {}

	@Transactional(readOnly = true)
	public Page page(UUID user, String slug, int page, String search, String department, String role) {
		var event = access.managed(user, slug);
		if (page < 0 || search.length() > 320 || department.length() > 120)
			throw new ResponseStatusException(BAD_REQUEST, "Invalid people directory filters.");
		String roleFilter = switch (role) {
			case "" -> "";
			case "assigned" -> " AND " + ANY_GRANT;
			case "unassigned" -> " AND NOT " + ANY_GRANT;
			case "imported" -> " AND imported";
			case "admin" -> " AND (owner OR admin)";
			case "nominee" -> " AND (owner OR admin OR nominee OR roster_nominee)";
			case "voter" -> " AND (owner OR admin OR voter OR roster_voter)";
			case "scorer" -> " AND (owner OR admin OR scorer)";
			case "hod" -> " AND (owner OR admin OR hod OR roster_hod)";
			case "assigned-hod" -> " AND hod_key IS NOT NULL";
			default -> throw new ResponseStatusException(BAD_REQUEST, "Unknown permission filter.");
		};
		var query = search.strip();
		var dept = department.strip();
		long total = db.queryForObject(DIRECTORY + "SELECT count(*) " + FILTERS + roleFilter, Long.class,
				event.id(), event.id(), query, dept);
		var content = db.query(DIRECTORY + "SELECT * " + FILTERS + roleFilter
				+ " ORDER BY lower(name), lower(email), row_id LIMIT ? OFFSET ?", AwardPeople::entry,
				event.id(), event.id(), query, dept, PAGE_SIZE, (long) page * PAGE_SIZE);
		return new Page(content, page, PAGE_SIZE, total);
	}

	private static Entry entry(ResultSet rs, int index) throws SQLException {
		return new Entry(rs.getObject("row_id", UUID.class), rs.getObject("profile_id", UUID.class),
				rs.getString("name"), rs.getString("email"), rs.getObject("created_at", OffsetDateTime.class),
				rs.getString("department"), rs.getBoolean("owner"),
				rs.getBoolean("imported"), rs.getObject("hod_id", UUID.class), rs.getString("hod_name"), rs.getObject("hod_key", UUID.class),
				new Grants(rs.getBoolean("nominee"), rs.getBoolean("voter"), rs.getBoolean("scorer"), rs.getBoolean("hod"), rs.getBoolean("admin")),
				new Grants(rs.getBoolean("roster_nominee"), rs.getBoolean("roster_voter"), false,
						rs.getBoolean("roster_hod"), false));
	}
}
