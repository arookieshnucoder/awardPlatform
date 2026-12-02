package wtf.hackhub.application.award;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

@Service
public class AwardRosterImport {
	public static final class InvalidRoster extends ResponseStatusException {
		InvalidRoster(HttpStatus status, String reason) { super(status, reason); }
	}
	private final AwardDirectory directory;
	private final JdbcTemplate db;

	public AwardRosterImport(AwardDirectory directory, JdbcTemplate db) {
		this.directory = directory;
		this.db = db;
	}

	@Transactional
	public AwardDirectory.Event create(UUID user, String slug, AwardDefinition definition, MultipartFile file) {
		var event = directory.create(user, slug, definition);
		replace(event.id(), file);
		return event;
	}

	@Transactional
	public AwardDirectory.Event save(UUID user, String slug, int version, AwardDefinition definition, MultipartFile file) {
		var event = directory.save(user, slug, version, definition);
		replace(event.id(), file);
		return event;
	}

	/** Caller holds the draft's directory row lock. Stable keys let manual assignments survive a re-import. */
	private void replace(UUID event, MultipartFile file) {
		var people = AwardRosterWorkbook.read(file);
		Object[] emails = people.stream().map(AwardRosterWorkbook.Person::email).toArray();
		Object[] heads = people.stream().filter(AwardRosterWorkbook.Person::hod).map(AwardRosterWorkbook.Person::email).toArray();
		if (Boolean.TRUE.equals(db.queryForObject("""
				SELECT EXISTS(SELECT 1 FROM award_event_members m JOIN award_event_members head
				    ON head.event_id=m.event_id AND head.member_key=m.hod_id
				    WHERE m.event_id=? AND m.profile_id IS NOT NULL AND head.roster_email IS NOT NULL
				      AND NOT (head.roster_email=ANY(?)))
				""", Boolean.class, event, new SqlArrayValue("text", heads))))
			throw new InvalidRoster(HttpStatus.CONFLICT, "The workbook removes a manually assigned HoD. Reassign their employees first.");
		db.batchUpdate("""
				INSERT INTO award_event_members(event_id,roster_id,roster_email,roster_name,department,
					can_nominate,can_vote,can_score,is_hod,allow_self_approval,personnel_number)
				VALUES(?,?,?,?,?,?,?,false,?,?,?)
				ON CONFLICT(event_id,roster_email) DO UPDATE SET roster_name=excluded.roster_name,
					department=excluded.department,can_nominate=excluded.can_nominate,can_vote=excluded.can_vote,
					can_score=excluded.can_score,is_hod=excluded.is_hod,allow_self_approval=excluded.allow_self_approval,
					personnel_number=coalesce(excluded.personnel_number,award_event_members.personnel_number),hod_id=NULL
				""", people, 500, (p, member) -> {
			p.setObject(1,event); p.setObject(2, UUID.randomUUID()); p.setString(3,member.email());
			p.setString(4,member.name()); p.setString(5,member.department()); p.setBoolean(6,member.employee());
			p.setBoolean(7,member.employee()); p.setBoolean(8,member.hod());
			p.setBoolean(9,member.self()); p.setString(10,member.personnelNumber());
		});
		db.batchUpdate("""
				UPDATE award_event_members m SET hod_id=head.member_key FROM award_event_members head
				WHERE m.event_id=? AND m.roster_email=? AND head.event_id=m.event_id AND head.roster_email=?
				""", people.stream().filter(p -> p.head() != null).toList(), 500, (p, member) -> {
			p.setObject(1,event); p.setString(2,member.email()); p.setString(3,member.head());
		});
		db.update("DELETE FROM award_event_members WHERE event_id=? AND roster_email IS NOT NULL AND NOT (roster_email=ANY(?))",
				event, new SqlArrayValue("text", emails));
	}
}
