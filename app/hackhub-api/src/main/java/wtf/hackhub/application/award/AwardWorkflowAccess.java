package wtf.hackhub.application.award;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.List;
import java.util.UUID;

@Service
public class AwardWorkflowAccess {
	private final JdbcTemplate db;
	private final AwardDirectory directory;
	private final Clock clock;

	public AwardWorkflowAccess(JdbcTemplate db, AwardDirectory directory, Clock clock) {
		this.db = db;
		this.directory = directory;
		this.clock = clock;
	}

	public record Member(UUID profileId, String name, String department, UUID hodId,
			boolean nominee, boolean voter, boolean scorer, boolean eventAdmin, boolean hod,
			boolean imported, boolean allowSelfApproval, @JsonIgnore UUID rosterHodKey, @JsonIgnore int voteWeight) {
		boolean canScore(AwardDefinition definition) { return scorer || (hod && !definition.usesSeparateVotingRoster()); }
		boolean isRosterHead(UUID key) { return key != null && key.equals(rosterHodKey); }
	}
	public record Person(UUID profileId, String name, String department, String selectionLabel) {}
	public record RosterRow(@JsonUnwrapped Member member, String email) {}
	public record Access(boolean canNominate, boolean canApprove, boolean canVote, boolean canScore, boolean canManage,
			boolean canViewResults, String nomineeDisplayName) {}
	public record Roles(@Email @Size(max = 320) String email, @Size(max = 120) String department,
			UUID hodId, boolean nominee, boolean voter, boolean scorer, boolean eventAdmin, boolean hod) {}

	// Older workbook imports copied is_hod into can_score. Committee grants belong to platform profiles.
	private static final String MEMBERS = """
			SELECT m.member_key, coalesce(m.roster_name,p.name) AS name, m.department, m.hod_id, m.can_nominate, m.can_vote,
			       (m.can_score AND m.profile_id IS NOT NULL), m.is_admin, m.is_hod, coalesce(m.roster_email,p.email) AS email,
			       m.roster_id IS NOT NULL AS imported, m.allow_self_approval
			FROM award_event_members m LEFT JOIN profiles p ON p.id = m.profile_id WHERE m.event_id = ?
			""";
	private static final RowMapper<Member> MAP = (r, i) -> {
		var key = r.getObject(1, UUID.class);
		boolean imported = r.getBoolean("imported");
		boolean hod = r.getBoolean(9);
		return new Member(key, r.getString(2), r.getString(3), r.getObject(4, UUID.class),
				r.getBoolean(5), r.getBoolean(6), r.getBoolean(7), r.getBoolean(8), hod,
				imported, r.getBoolean("allow_self_approval"), imported && hod ? key : null, 1);
	};
	// An ambiguous email or NT grants no workbook permissions for that identity.
	static final String VERIFIED = """
			WITH claims AS (SELECT profile_id,
			    CASE WHEN count(DISTINCT lower(verified_email))=1 THEN min(lower(verified_email)) END AS email,
			    CASE WHEN count(DISTINCT nt)=1 THEN min(nt) END AS nt,
			    CASE WHEN count(DISTINCT award_department)=1 THEN min(award_department) END AS department
			    FROM sso_identities GROUP BY profile_id),
			verified AS (SELECT c.profile_id,c.department,
			    CASE WHEN NOT EXISTS (SELECT 1 FROM sso_identities s WHERE s.profile_id<>c.profile_id
			        AND lower(s.verified_email)=c.email) THEN c.email END AS email,
			    CASE WHEN NOT EXISTS (SELECT 1 FROM sso_identities s WHERE s.profile_id<>c.profile_id
			        AND s.nt=c.nt) THEN c.nt END AS nt
			    FROM claims c)
			""";
	private static final String MEMBER_DIRECTORY = VERIFIED + """
			SELECT m.member_key, coalesce(m.roster_name,p.name) AS name,
			       coalesce(nullif(btrim(m.department), ''), nullif(btrim(account.department), ''),
			                nullif(btrim(imported.department), ''), btrim(p.org_code), '') AS department
			FROM award_event_members m
			LEFT JOIN verified account ON account.profile_id=m.profile_id
			LEFT JOIN verified imported ON imported.email=m.roster_email
			LEFT JOIN profiles p ON p.id=coalesce(m.profile_id,imported.profile_id)
			WHERE m.event_id=?
			""";
	private static final RowMapper<Person> DIRECTORY_PERSON = (row, index) -> {
		String name = row.getString("name");
		String department = row.getString("department");
		return new Person(row.getObject("member_key", UUID.class), name, department, nameWithDepartment(name, department));
	};

	/** Resolve the slug and caller together. Legacy BD keeps its own controllers and roster. */
	public AwardDirectory.Event event(UUID user, String slug) {
		var e = configured(user, slug);
		if (!e.published()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		return e;
	}

	private AwardDirectory.Event configured(UUID user, String slug) {
		var e = directory.get(user, slug, false);
		if (!"configured".equals(e.entryType())) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		return e;
	}

	/** Lock this edition before reading its current manager grants for a write. */
	public AwardDirectory.Event eventForWrite(UUID user, String slug) {
		if (db.queryForList("SELECT id FROM award_events WHERE slug=? FOR SHARE", UUID.class, slug).isEmpty())
			throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		return event(user, slug);
	}

	private static final DateTimeFormatter DEADLINE = DateTimeFormatter.ofPattern("d MMM uuuu, HH:mm", Locale.UK);
	private static final DateTimeFormatter DEADLINE_SECONDS = DateTimeFormatter.ofPattern("d MMM uuuu, HH:mm:ss", Locale.UK);

	String stageNotice(AwardDirectory.Event event, String stage) {
		if (event.canManage()) return null;
		var range = event.definition().windows().get(stage);
		var now = clock.instant();
		if (range != null && !now.isBefore(range.opensAt().toInstant()) && now.isBefore(range.closesAt().toInstant())) return null;
		var name = switch (stage) {
			case "nomination" -> "Nomination";
			case "resubmission" -> "Resubmission";
			case "approval" -> "HoD Approval";
			case "voting" -> "Voting";
			case "scoring" -> "Committee Scoring";
			default -> throw new IllegalArgumentException("Unknown award stage: " + stage);
		};
		if (range == null || now.isBefore(range.opensAt().toInstant())) return name + " is coming soon.";
		var zone = ZoneId.of(event.definition().timezone());
		var end = range.closesAt().atZoneSameInstant(zone);
		var format = end.getSecond() == 0 && end.getNano() == 0 ? DEADLINE : DEADLINE_SECONDS;
		return name + " Section is closed at " + format.format(end) + " (" + zone + ").";
	}

	public void requireOpen(AwardDirectory.Event event, String stage) {
		var notice = stageNotice(event, stage);
		if (notice != null) throw new StageUnavailable(notice);
	}

	public static final class StageUnavailable extends ResponseStatusException {
		StageUnavailable(String notice) { super(HttpStatus.CONFLICT, notice); }
	}

	public Member member(UUID eventId, UUID user) {
		var matches = db.query(VERIFIED + ", caller_identity AS (SELECT email,nt FROM verified WHERE profile_id=?) "
				+ MEMBERS + """
				 AND (m.profile_id=? OR m.roster_email=(SELECT email FROM caller_identity)
				     OR m.nt=(SELECT nt FROM caller_identity))
				 ORDER BY (m.roster_email IS NOT NULL) DESC, imported DESC
				""", MAP, user, eventId, user);
		if (matches.isEmpty()) return null;
		var first = matches.getFirst();
		var employee = matches.stream().filter(Member::nominee).findFirst().orElse(null);
		String department = matches.stream().map(Member::department).filter(d -> !d.isBlank()).findFirst()
				.orElseGet(() -> profileDepartment(user));
		UUID headKey = matches.stream().filter(m -> m.rosterHodKey() != null).map(Member::rosterHodKey).findFirst().orElse(null);
		return new Member(first.profileId(), first.name(), department, employee == null ? null : employee.hodId(),
				employee != null, matches.stream().anyMatch(Member::voter), matches.stream().anyMatch(Member::scorer),
				matches.stream().anyMatch(Member::eventAdmin), matches.stream().anyMatch(Member::hod),
				first.imported(), first.allowSelfApproval(), headKey, 1);
	}

	private String profileDepartment(UUID user) {
		return db.queryForObject(VERIFIED + """
				SELECT coalesce(v.department, btrim(p.org_code), '') FROM profiles p
				LEFT JOIN verified v ON v.profile_id=p.id WHERE p.id=?
				""", String.class, user);
	}

	Member member(AwardDirectory.Event event, UUID user) {
		var member = member(event.id(), user);
		boolean split = event.definition().usesSeparateVotingRoster();
		boolean admin = event.canManage();
		if (!split && !admin) return member;
		var voting = split ? votingGrant(event.id(), user) : null;
		if (member == null) {
			if (voting == null && !admin) return null;
			var name = db.queryForObject("SELECT name FROM profiles WHERE id=?", String.class, user);
			member = new Member(user, name, profileDepartment(user), null, false, false, false, false, false, false, false, null, 1);
		}
		boolean inheritedVoteOrScore = split ? event.owner() || voting != null : admin;
		String department = member.department().isBlank() && voting != null ? voting.department() : member.department();
		return new Member(member.profileId(), member.name(), department, member.hodId(), admin || member.nominee(),
				inheritedVoteOrScore || member.voter(), inheritedVoteOrScore || member.scorer(),
				admin, admin || member.hod(), member.imported(), member.allowSelfApproval(),
				member.rosterHodKey(), voting == null ? 1 : voting.weight());
	}

	private record VotingGrant(int weight, String department) {}

	// Each row can grant access to one account. A verified NT match takes precedence over the email.
	static final String VOTING_IDENTITY = """
			(b.nt = v.nt OR (b.email = v.email
			    AND NOT EXISTS (SELECT 1 FROM verified preferred WHERE preferred.nt = b.nt)))
			""";

	private VotingGrant votingGrant(UUID event, UUID user) {
		return db.query(VERIFIED + """
				SELECT b.weight, b.department FROM award_event_voting_roster b JOIN verified v ON %s
				WHERE b.event_id=? AND v.profile_id=? ORDER BY b.weight DESC, (b.department = ''), b.id LIMIT 1
				""".formatted(VOTING_IDENTITY), (rs, i) -> new VotingGrant(rs.getInt("weight"), rs.getString("department")), event, user)
				.stream().findFirst().orElse(null);
	}

	/** Resolve a directory selection, including a workbook employee who has never signed in. */
	Member byKey(UUID event, UUID key) {
		return db.query(MEMBERS + " AND m.member_key=?", MAP,event,key).stream().findFirst().orElse(null);
	}

	Member selectedPerson(UUID event, UUID key) {
		var row = byKey(event, key);
		return row == null || row.imported() ? row : member(event, key);
	}

	String selectedCoreMemberLabel(UUID event, Member member) {
		if (member.department().isBlank()) {
			return db.query(MEMBER_DIRECTORY + " AND m.member_key=?", DIRECTORY_PERSON, event, member.profileId())
					.stream().findFirst().map(Person::selectionLabel).orElseGet(() -> nameWithDepartment(member.name(), ""));
		}
		return nameWithDepartment(member.name(), member.department());
	}

	private static String nameWithDepartment(String name, String department) {
		String registeredName = name.strip();
		String org = department == null ? "" : department.strip();
		int suffix = registeredName.lastIndexOf('(');
		if (suffix > 0 && registeredName.endsWith(")")) {
			if (org.isEmpty()) org = registeredName.substring(suffix + 1, registeredName.length() - 1).strip();
			registeredName = registeredName.substring(0, suffix).strip();
		}
		String english = registeredName.substring(registeredName.lastIndexOf('/') + 1).strip()
				.replaceFirst("(?i)^(Mr|Mrs|Ms|Miss|Dr|Prof)\\.?\\s+", "");
		String displayName = english.isBlank() ? registeredName : english;
		return org.isEmpty() ? displayName : displayName + " (" + org + ")";
	}

	public Access access(UUID user, String slug) {
		var event = configured(user, slug);
		var m = member(event, user);
		boolean canNominate = m != null && m.nominee() && (m.hodId() != null || event.canManage());
		return new Access(canNominate, m != null && m.hod(),
				m != null && m.voter(), event.definition().allowsScoring() && m != null && m.canScore(event.definition()),
				event.canManage(), event.canManage(), canNominate ? nameWithDepartment(m.name(), m.department()) : null);
	}

	public List<Person> members(UUID user, String slug, String search) {
		var event = event(user, slug);
		var m = member(event.id(), user);
		if (!event.canManage() && (m == null || !m.nominee())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
		return db.query(MEMBER_DIRECTORY + """
				 AND m.nt IS NULL
				 AND NOT EXISTS (SELECT 1 FROM award_event_members i
				    WHERE i.event_id=m.event_id AND i.roster_email=account.email)
				 AND position(lower(?) in lower(concat_ws(' ', coalesce(m.roster_name,p.name), m.department,
				     account.department, imported.department, p.org_code))) > 0
				 ORDER BY name,m.member_key LIMIT 50
				""",
				DIRECTORY_PERSON, event.id(), search.strip());
	}

	AwardDirectory.Event managed(UUID user, String slug) {
		var event = configured(user, slug);
		if (!event.canManage()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Event administrator required.");
		return event;
	}

	public List<RosterRow> roster(UUID user, String slug) {
		return db.query(MEMBERS + " ORDER BY name,m.member_key",
				(r, i) -> new RosterRow(MAP.mapRow(r, i), r.getString("email")), managed(user, slug).id());
	}

	/** Null id adds an existing platform account by exact email; updates stay bound to the event and profile IDs. */
	@Transactional
	public Member saveMember(UUID user, String slug, UUID id, Roles roles) {
		return storeMember(user, slug, id, roles, false);
	}

	@Transactional
	public Member savePerson(UUID user, String slug, UUID id, Roles roles) {
		return storeMember(user, slug, id, roles, true);
	}

	private Member storeMember(UUID user, String slug, UUID id, Roles roles, boolean upsert) {
		// Serialise grants and revocations for this event, then re-read the caller's right to manage it.
		db.queryForList("SELECT id FROM award_events WHERE slug=? FOR UPDATE", UUID.class, slug);
		var eventId = managed(user, slug).id();
		UUID profileId = id;
		boolean insert = id == null;
		if (id == null) {
			if (roles.email() == null || roles.email().isBlank())
				throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the account email.");
			var matches = db.queryForList("SELECT id FROM profiles WHERE lower(email)=lower(?) LIMIT 2", UUID.class, roles.email().strip());
			if (matches.size() != 1) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the exact email of one registered account.");
			profileId = matches.getFirst();
		} else {
			var existing = byKey(eventId, id);
			if (existing == null && upsert &&
					Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS (SELECT 1 FROM profiles WHERE id=?)", Boolean.class, id)))
				insert = true;
			else if (existing == null || existing.imported()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		}
		if (roles.nominee() && roles.hodId() == null)
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Assign a HoD before enabling nominations.");
		if (roles.hodId() != null) {
			var head = byKey(eventId, roles.hodId());
			var effective = member(eventId, profileId);
			if (head == null || !head.hod() || profileId.equals(roles.hodId()) ||
					(effective != null && (effective.profileId().equals(roles.hodId()) || effective.isRosterHead(roles.hodId()))))
				throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a different HoD registered for this event.");
		}
		if (!insert && !roles.hod() && Boolean.TRUE.equals(db.queryForObject("""
				SELECT EXISTS (SELECT 1 FROM award_event_members WHERE event_id=? AND hod_id=?)
				    OR EXISTS (SELECT 1 FROM award_nominations WHERE event_id=? AND hod_id=? AND status='pending' AND NOT deleted)
				""", Boolean.class, eventId, id, eventId, id)))
			throw new ResponseStatusException(HttpStatus.CONFLICT, "This HoD still has assigned employees or pending approvals.");
		String department = roles.department() == null ? "" : roles.department().strip();
		if (department.isBlank() && upsert)
			department = profileDepartment(profileId);
		if (insert) {
			try {
				db.update("""
						INSERT INTO award_event_members (department,hod_id,can_nominate,can_vote,can_score,is_admin,is_hod,event_id,profile_id)
						VALUES (?,?,?,?,?,?,?,?,?)
						""", department, roles.hodId(), roles.nominee(), roles.voter(), roles.scorer(), roles.eventAdmin(), roles.hod(), eventId, profileId);
			} catch (DuplicateKeyException duplicate) {
				throw new ResponseStatusException(HttpStatus.CONFLICT, "This person already belongs to this event. Edit the existing entry.");
			}
		} else {
			db.update("""
					UPDATE award_event_members SET department=?,hod_id=?,can_nominate=?,can_vote=?,can_score=?,is_admin=?,is_hod=?
					WHERE event_id=? AND profile_id=?
					""", department, roles.hodId(), roles.nominee(), roles.voter(), roles.scorer(), roles.eventAdmin(), roles.hod(), eventId, id);
		}
		return byKey(eventId, profileId);
	}
}
