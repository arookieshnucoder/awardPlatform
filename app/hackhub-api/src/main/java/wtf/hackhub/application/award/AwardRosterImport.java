package wtf.hackhub.application.award;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;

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
		return create(user, slug, definition, file, null);
	}

	@Transactional
	public AwardDirectory.Event create(UUID user, String slug, AwardDefinition definition, MultipartFile file, MultipartFile votingFile) {
		var event = directory.create(user, slug, definition);
		importSheets(event, file, votingFile);
		return event;
	}

	@Transactional
	public AwardDirectory.Event save(UUID user, String slug, int version, AwardDefinition definition, MultipartFile file) {
		return save(user, slug, version, definition, file, null);
	}

	@Transactional
	public AwardDirectory.Event save(UUID user, String slug, int version, AwardDefinition definition, MultipartFile file, MultipartFile votingFile) {
		var event = directory.save(user, slug, version, definition);
		importSheets(event, file, votingFile);
		return event;
	}

	private void importSheets(AwardDirectory.Event event, MultipartFile file, MultipartFile votingFile) {
		boolean split = event.definition().usesSeparateVotingRoster();
		if (votingFile != null && !split)
			throw new InvalidRoster(HttpStatus.BAD_REQUEST, "A separate voting workbook is available for newly registered activities.");
		if (file != null) replace(event.id(), file, !split);
		if (votingFile != null) replaceVoting(event.id(), AwardVotingWorkbook.read(votingFile));
	}

	private void replaceVoting(UUID event, List<AwardVotingWorkbook.Voter> voters) {
		db.update("DELETE FROM award_event_voting_roster WHERE event_id=?", event);
		db.update("""
				INSERT INTO award_event_voting_roster(event_id,id,email,nt,display_name,department,weight)
				SELECT ?,gen_random_uuid(),email,nt,name,department,weight
				FROM unnest(?::text[],?::text[],?::text[],?::text[],?::smallint[]) AS voting(email,nt,name,department,weight)
				""", event, column("text", voters, AwardVotingWorkbook.Voter::email), column("text", voters, AwardVotingWorkbook.Voter::nt),
				column("text", voters, AwardVotingWorkbook.Voter::name), column("text", voters, AwardVotingWorkbook.Voter::department),
				column("int2", voters, v -> (short) v.weight()));
	}

	/** Caller holds the draft's directory row lock. Stable keys let manual assignments survive a re-import. */
	private void replace(UUID event, MultipartFile file, boolean employeeCanVote) {
		var people = AwardRosterWorkbook.read(file);
		Map<String, UUID> ids = new HashMap<>();
		db.query("""
				SELECT roster_id, coalesce('nt:' || nt, roster_email, 'person:' || personnel_number) AS identity_key
				FROM award_event_members WHERE event_id=? AND roster_id IS NOT NULL
				""", rs -> { ids.put(rs.getString("identity_key"), rs.getObject("roster_id", UUID.class)); }, event);
		for (var person : people) ids.computeIfAbsent(person.key(), ignored -> UUID.randomUUID());
		Object[] heads = people.stream().filter(AwardRosterWorkbook.Person::hod).map(p -> ids.get(p.key())).toArray();
		if (Boolean.TRUE.equals(db.queryForObject("""
				SELECT EXISTS(SELECT 1 FROM award_event_members m JOIN award_event_members head
				    ON head.event_id=m.event_id AND head.member_key=m.hod_id
				    WHERE m.event_id=? AND m.profile_id IS NOT NULL AND head.roster_id IS NOT NULL
				      AND NOT (head.roster_id=ANY(?)))
				""", Boolean.class, event, new SqlArrayValue("uuid", heads))))
			throw new InvalidRoster(HttpStatus.CONFLICT, "The workbook removes a manually assigned HoD. Reassign their employees first.");
		// One statement makes the employee-to-HoD foreign keys visible together and avoids per-row updates.
		db.update("""
				INSERT INTO award_event_members AS existing (event_id,roster_id,roster_email,roster_name,department,nt,
					can_nominate,can_vote,can_score,is_hod,allow_self_approval,personnel_number,hod_id)
				SELECT ?,roster_id,email,name,department,nt,employee,employee AND ?,false,hod,self,personnel_number,hod_id
				FROM unnest(?::uuid[],?::text[],?::text[],?::text[],?::text[],?::boolean[],?::boolean[],?::boolean[],?::text[],?::uuid[])
				    AS imported(roster_id,email,name,department,nt,employee,hod,self,personnel_number,hod_id)
				ON CONFLICT(event_id,member_key) DO UPDATE SET roster_name=excluded.roster_name,
					department=excluded.department,can_nominate=excluded.can_nominate,can_vote=excluded.can_vote,
					can_score=excluded.can_score,is_hod=excluded.is_hod,allow_self_approval=excluded.allow_self_approval,
					personnel_number=coalesce(excluded.personnel_number,existing.personnel_number),hod_id=excluded.hod_id
				WHERE (existing.roster_name,existing.department,existing.can_nominate,existing.can_vote,existing.can_score,
				       existing.is_hod,existing.allow_self_approval,existing.personnel_number,existing.hod_id)
				  IS DISTINCT FROM (excluded.roster_name,excluded.department,excluded.can_nominate,excluded.can_vote,excluded.can_score,
				       excluded.is_hod,excluded.allow_self_approval,coalesce(excluded.personnel_number,existing.personnel_number),excluded.hod_id)
				""", event, employeeCanVote, column("uuid", people, p -> ids.get(p.key())), column("text", people, AwardRosterWorkbook.Person::email),
				column("text", people, AwardRosterWorkbook.Person::name), column("text", people, AwardRosterWorkbook.Person::department),
				column("text", people, AwardRosterWorkbook.Person::nt), column("bool", people, AwardRosterWorkbook.Person::employee),
				column("bool", people, AwardRosterWorkbook.Person::hod), column("bool", people, AwardRosterWorkbook.Person::self),
				column("text", people, AwardRosterWorkbook.Person::personnelNumber), column("uuid", people, p -> ids.get(p.head())));
		db.update("DELETE FROM award_event_members WHERE event_id=? AND roster_id IS NOT NULL AND NOT (roster_id=ANY(?))",
				event, column("uuid", people, p -> ids.get(p.key())));
	}

	private static <T> SqlArrayValue column(String type, List<T> people, Function<T, ?> read) {
		return new SqlArrayValue(type, people.stream().map(read).toArray());
	}
}
