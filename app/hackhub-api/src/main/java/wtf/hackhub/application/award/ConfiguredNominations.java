package wtf.hackhub.application.award;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.apache.tika.Tika;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.NominationFormatting;
import wtf.hackhub.application.storage.StoragePort;

import java.io.IOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Pattern;

@Service
public class ConfiguredNominations {
	private static final String ROWS = """
			SELECT n.*, coalesce(n.roster_hod_id,n.hod_id) AS reviewer_key, COALESCE((SELECT jsonb_agg(jsonb_build_object('revision', h.revision, 'status', h.status,
			    'actorId', h.actor_id, 'comment', h.comment, 'at', h.created_at)
			    ORDER BY h.revision, (h.status <> 'pending'))
			  FROM award_nomination_history h WHERE h.event_id = n.event_id AND h.nomination_id = n.id), '[]') history
			FROM award_nominations n
			""";
	private static final Pattern WORD = Pattern.compile("(?U)\\S+");
	private static final Pattern INVISIBLE_TEXT = Pattern.compile("(?U)[\\s\\p{Cf}]*");
	private static final Pattern UUID_TEXT = Pattern.compile("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);
	private static final String FORMATS_KEY = "_formats";
	private static final String DRAFT_SCOPE = """
			WHERE event_id=? AND submitter_id=? AND nomination_type=?
			  AND track_id IS NOT DISTINCT FROM ? AND source_id IS NOT DISTINCT FROM ? AND source_revision IS NOT DISTINCT FROM ?
			""";
	private static final long MIB = 1024L * 1024;
	private static final long MAX_DRAFT_CHARACTERS = 16 * MIB;
	private static final Set<String> IMAGES = Set.of("image/jpeg", "image/png", "image/webp");
	private static final Set<String> TEAM_DOCUMENTS = Set.of("application/pdf", "text/plain", "text/markdown", "application/zip");
	private final AwardWorkflowAccess access;
	private final JdbcTemplate db;
	private final ObjectMapper json;
	private final StoragePort storage;
	private final String bucket;
	private final Tika detector = new Tika();

	public ConfiguredNominations(AwardWorkflowAccess access, JdbcTemplate db, ObjectMapper json, StoragePort storage,
			@Value("${app.minio.buckets.award-nominations:hackhub-award-nominations}") String bucket) {
		this.access = access;
		this.db = db;
		this.json = json;
		this.storage = storage;
		this.bucket = bucket;
	}

	public record Submission(@NotNull @jakarta.validation.constraints.Pattern(regexp = "team|individual") String nominationType, @NotBlank @Size(max = 64) String trackId,
			@NotBlank @Size(max = AwardDefinition.NOMINATION_TITLE_LENGTH) String title, @NotNull ObjectNode answers, @Positive Integer revision, ObjectNode formats,
			UUID submissionId) {
		public Submission(String nominationType, String trackId, String title, ObjectNode answers, Integer revision, ObjectNode formats) {
			this(nominationType, trackId, title, answers, revision, formats, null);
		}

		public Submission(String nominationType, String trackId, String title, ObjectNode answers, Integer revision) {
			this(nominationType, trackId, title, answers, revision, null);
		}
	}

	public record Decision(@Positive int revision,
			@jakarta.validation.constraints.Pattern(regexp = "approved|rejected") @NotNull String decision,
			@Size(max = 5000) String comment) {}

	public record ApprovalSelection(@NotNull UUID id, @Positive int revision) {}
	public record BatchDecision(@NotEmpty List<@NotNull @Valid ApprovalSelection> items,
			@jakarta.validation.constraints.Pattern(regexp = "approved|rejected") @NotNull String decision,
			@Size(max = 5000) String comment) {}
	private record ApprovalTarget(UUID submitterId, UUID reviewerKey, String status, int revision, int selectedRevision) {}

	public record DraftInput(@Positive int eventVersion, @NotNull ObjectNode payload) {}
	public record Draft(JsonNode payload) {}

	public record Nomination(UUID id, String nominationType, String trackId, String title, String department,
			UUID submitterId, String submitterName, UUID hodId, String status, int revision, JsonNode answers,
			JsonNode memberNames, JsonNode fileNames, JsonNode history, OffsetDateTime createdAt, OffsetDateTime updatedAt,
			@JsonInclude(JsonInclude.Include.NON_NULL) Boolean canDecide,
			@JsonInclude(JsonInclude.Include.NON_NULL) JsonNode formats) {
		private Nomination candidateView(ObjectMapper json) {
			return new Nomination(id, nominationType, trackId, title, department, submitterId, submitterName,
					null, status, revision, answers, memberNames, fileNames, json.createArrayNode(), createdAt, updatedAt, null, formats);
		}

		private Nomination withDecisionPermission(boolean allowed) {
			return new Nomination(id, nominationType, trackId, title, department, submitterId, submitterName,
					hodId, status, revision, answers, memberNames, fileNames, history, createdAt, updatedAt, allowed, formats);
		}

		private Nomination previewFor(AwardDirectory.Event event) {
			if (event.owner()) return this;
			var restrictedKeys = event.definition().forms().getOrDefault(nominationType, List.of()).stream()
					.filter(field -> Boolean.TRUE.equals(field.ownerOnly())).map(AwardDefinition.Field::key).toList();
			if (restrictedKeys.isEmpty()) return this;
			var visibleAnswers = ((ObjectNode) answers).deepCopy().remove(restrictedKeys);
			return new Nomination(id, nominationType, trackId, title, department, submitterId, submitterName,
					hodId, status, revision, visibleAnswers, memberNames, fileNames, history, createdAt, updatedAt, canDecide, formats);
		}
	}
	public record Uploaded(UUID id, String name) {}
	public record SubmissionSlot(String nominationType, boolean deleted) {}
	public record ManagedNomination(UUID id, String title, String nominationType, String trackId, String submitterName,
			String status, boolean deleted, String deleteBy) {}
	private record Evidence(ObjectNode answers, ObjectNode members, ObjectNode files, ObjectNode formats) {
		ObjectNode storedAnswers() {
			if (formats.isEmpty()) return answers;
			return answers.deepCopy().set(FORMATS_KEY, formats);
		}
	}
	private record FileInfo(UUID id, UUID owner, String type, String key, String name, String objectKey) {}

	public List<Nomination> mine(UUID user, String slug) {
		var event = access.event(user, slug);
		return db.query(ROWS + " WHERE n.event_id=? AND n.submitter_id=? AND NOT n.deleted ORDER BY n.updated_at DESC,n.id",
				this::row, event.id(), user).stream().map(n -> n.previewFor(event)).toList();
	}

	public List<SubmissionSlot> submissionSlots(UUID user, String slug) {
		var event = access.event(user, slug);
		return db.query("SELECT DISTINCT nomination_type,deleted FROM award_nominations WHERE event_id=? AND submitter_id=? AND NOT deleted",
				(rs, i) -> new SubmissionSlot(rs.getString("nomination_type"), rs.getBoolean("deleted")), event.id(), user);
	}

	public List<ManagedNomination> manage(UUID user, String slug) {
		var event = access.managed(user, slug);
		return db.query("""
				SELECT id,title,nomination_type,track_id,submitter_name,status,deleted,deleteby
				FROM award_nominations WHERE event_id=? ORDER BY deleted, updated_at DESC, id
				""", (rs, i) -> new ManagedNomination(rs.getObject("id", UUID.class), rs.getString("title"),
				rs.getString("nomination_type"), rs.getString("track_id"), rs.getString("submitter_name"), rs.getString("status"),
				rs.getBoolean("deleted"), rs.getString("deleteby")), event.id());
	}

	@Transactional
	public void softDelete(UUID user, String slug, UUID id) {
		var event = access.eventForWrite(user, slug);
		if (!event.canManage()) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
		int updated = db.update("""
				UPDATE award_nominations SET deleted=true, deleteby=(SELECT email FROM profiles WHERE id=?)
				WHERE event_id=? AND id=? AND NOT deleted
				""", user, event.id(), id);
		if (updated == 0 && !Boolean.TRUE.equals(db.queryForObject("""
				SELECT EXISTS (SELECT 1 FROM award_nominations WHERE event_id=? AND id=? AND deleted)
				""", Boolean.class, event.id(), id))) throw missing();
	}

	public List<Nomination> approvals(UUID user, String slug) {
		var event = access.event(user, slug);
		var head = requireHod(event, user);
		access.requireOpen(event, "approval");
		String activeRows = ROWS + " WHERE n.event_id=? AND NOT n.deleted";
		String order = " ORDER BY (n.status='pending') DESC,n.updated_at DESC,n.id";
		var rows = event.canManage()
				? db.query(activeRows + order, this::row, event.id())
				: db.query(activeRows + " AND (n.hod_id=? OR n.roster_hod_id=?)" + order,
						this::row, event.id(), user, head.rosterHodKey());
		return rows.stream().map(n -> n.withDecisionPermission(
				"pending".equals(n.status()) && mayDecide(event, user, head, n.submitterId(), n.hodId())).previewFor(event)).toList();
	}

	public Nomination detail(UUID user, String slug, UUID id) {
		var event = access.event(user, slug);
		return visible(user, event, load(event.id(), id)).previewFor(event);
	}

	public Nomination forResubmission(UUID user, String slug, UUID id) {
		var event = access.event(user, slug);
		var nomination = load(event.id(), id);
		if (!user.equals(nomination.submitterId()) || !"rejected".equals(nomination.status())) throw missing();
		access.requireOpen(event, "resubmission");
		return nomination;
	}

	private Nomination visible(UUID user, AwardDirectory.Event event, Nomination n) {
		if (user.equals(n.submitterId()) || event.canManage()) return n;
		var member = access.member(event, user);
		if (member != null) {
			if (member.eventAdmin()) return n;
			if (member.hod() && (user.equals(n.hodId()) || member.isRosterHead(n.hodId()))) {
				if (n.status().equals("pending")) access.requireOpen(event, "approval");
				return n;
			}
			boolean scorer = event.definition().allowsScoring() && member.canScore(event.definition());
			if (n.status().equals("approved") && (member.voter() || scorer)) {
				var voting = member.voter() ? access.stageNotice(event, "voting") : null;
				var scoring = scorer ? access.stageNotice(event, "scoring") : null;
				if ((member.voter() && voting == null) || (scorer && scoring == null)) return n.candidateView(json);
				if (member.voter() && Boolean.TRUE.equals(db.queryForObject(
						"SELECT EXISTS(SELECT 1 FROM award_votes WHERE event_id=? AND nomination_id=? AND voter_id=?)",
						Boolean.class, event.id(), n.id(), user))) return n.candidateView(json);
				throw new AwardWorkflowAccess.StageUnavailable(member.voter() ? voting : scoring);
			}
		}
		throw missing();
	}

	public Draft draft(UUID user, String slug, String type, String trackId, UUID source, Integer revision) {
		var event = access.event(user, slug);
		var track = draftScopeTrack(user, event, type, trackId, source, revision);
		var payload = db.queryForList("SELECT payload::text FROM award_nomination_drafts " + DRAFT_SCOPE + " AND config_version=?",
				String.class, event.id(), user, type, track, source, revision, event.version()).stream().findFirst();
		try {
			return new Draft(payload.isPresent() ? json.readTree(payload.get()) : null);
		} catch (JsonProcessingException e) {
			throw new IllegalStateException("Invalid stored nomination draft.", e);
		}
	}

	@Transactional
	public Draft saveDraft(UUID user, String slug, String type, String trackId, UUID source, Integer revision, DraftInput input) {
		var event = access.eventForWrite(user, slug);
		lockDraft(event.id(), user, type);
		var track = draftScopeTrack(user, event, type, trackId, source, revision);
		if (track != null && !track.equals(input.payload().path("trackId").textValue()))
			throw bad("The draft track must match the selected track.");
		access.requireOpen(event, source == null ? "nomination" : "resubmission");
		if (input.eventVersion() != event.version()) throw conflict("The event form changed. Reopen it before saving.");
		if (source == null && !Boolean.TRUE.equals(event.definition().allowMultipleNominations())
				&& submissionSlots(user, slug).stream().anyMatch(slot -> type.equals(slot.nominationType())))
			throw conflict("You already submitted this nomination type for this event.");
		var payload = input.payload().toString();
		if (payload.length() > MAX_DRAFT_CHARACTERS) throw bad("This nomination draft is too large.");
		db.update("""
				INSERT INTO award_nomination_drafts(event_id,submitter_id,nomination_type,track_id,source_id,source_revision,config_version,payload)
				VALUES(?,?,?,?,?,?,?,?::jsonb)
				ON CONFLICT ON CONSTRAINT award_nomination_drafts_scope_key
				DO UPDATE SET config_version=excluded.config_version,payload=excluded.payload,updated_at=now()
				""", event.id(), user, type, track, source, revision, event.version(), payload);
		return new Draft(input.payload());
	}

	private String draftScopeTrack(UUID user, AwardDirectory.Event event, String type, String trackId, UUID source, Integer revision) {
		fields(event.definition(), type);
		author(event, user);
		if ((source == null) != (revision == null) || (revision != null && revision < 1))
			throw bad("Use a nomination ID and its current revision together.");
		if (source == null) {
			requireTrack(event, trackId);
			return trackId;
		}
		var current = load(event.id(), source);
		if (!user.equals(current.submitterId())) throw missing();
		if (!type.equals(current.nominationType()) || current.revision() != revision || !"rejected".equals(current.status()))
			throw conflict("Only the current rejected revision can be edited.");
		return null;
	}

	private void lockDraft(UUID event, UUID user, String type) {
		db.query("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", rs -> {},
				"award-nomination-draft:" + event + ":" + user + ":" + type);
	}

	private void clearDraft(UUID event, UUID user, String type, String track, UUID source, Integer revision) {
		db.update("DELETE FROM award_nomination_drafts " + DRAFT_SCOPE, event, user, type, track, source, revision);
	}

	@Transactional
	public Nomination submit(UUID user, String slug, Submission input) {
		var event = access.eventForWrite(user, slug);
		if (input.revision() != null) throw bad("A new nomination cannot include a revision.");
		var assignment = author(event, user);
		var member = assignment.employee();
		var evidence = validate(event, user, input);
		access.requireOpen(event, "nomination");
		lockDraft(event.id(), user, input.nominationType());
		boolean singleSlot = !Boolean.TRUE.equals(event.definition().allowMultipleNominations());
		var id = !singleSlot && input.submissionId() != null ? input.submissionId() : UUID.randomUUID();
		int added = db.update("""
				INSERT INTO award_nominations(event_id,id,config_version,submitter_id,submitter_name,department,hod_id,roster_hod_id,
				  nomination_type,track_id,title,answers,member_names,file_names,status,revision,single_submission_slot)
				VALUES(?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,?::jsonb,'pending',1,?)
				ON CONFLICT DO NOTHING
				""", event.id(), id, event.version(), user, member.name(), member.department(), assignment.profileHead(), assignment.workbookHead(),
				input.nominationType(), input.trackId(), input.title().strip(), evidence.storedAnswers().toString(),
				evidence.members().toString(), evidence.files().toString(), singleSlot);
		if (added == 0) {
			var existing = db.query(ROWS + """
					 WHERE n.event_id=? AND n.submitter_id=? AND n.nomination_type=? AND NOT n.deleted
					 AND n.single_submission_slot=? AND (n.single_submission_slot OR n.id=?)
					""", this::row, event.id(), user, input.nominationType(), singleSlot, id).stream().findFirst().orElse(null);
			if (existing != null && existing.revision() == 1 && sameSubmission(existing, input, evidence))
				return existing.previewFor(event);
			throw conflict(singleSlot ? "You already submitted this nomination type for this event."
					: "This submission identifier is already in use.");
		}
		recordSubmission(event.id(), id, user);
		clearDraft(event.id(), user, input.nominationType(), input.trackId(), null, null);
		return load(event.id(), id).previewFor(event);
	}

	@Transactional
	public Nomination resubmit(UUID user, String slug, UUID id, Submission input) {
		var event = access.eventForWrite(user, slug);
		lockDraft(event.id(), user, input.nominationType());
		lock(event.id(), id);
		var current = load(event.id(), id);
		if (!user.equals(current.submitterId())) throw missing();
		access.requireOpen(event, "resubmission");
		if (!current.nominationType().equals(input.nominationType()) || input.revision() == null)
			throw bad("Resubmit the same nomination type and include the rejected revision.");
		var assignment = author(event, user);
		var member = assignment.employee();
		var evidence = validate(event, user, input);
		if (current.revision() == (long) input.revision() + 1 && sameSubmission(current, input, evidence))
			return current.previewFor(event);
		if (current.revision() != input.revision() || !"rejected".equals(current.status()))
			throw conflict("Only the current rejected revision can be resubmitted.");
		db.update("""
				UPDATE award_nominations SET track_id=?,title=?,answers=?::jsonb,member_names=?::jsonb,file_names=?::jsonb,
				  config_version=?,hod_id=?,roster_hod_id=?,submitter_name=?,department=?,revision=revision+1,status='pending',updated_at=now()
				WHERE event_id=? AND id=?
				""", input.trackId(), input.title().strip(), evidence.storedAnswers().toString(), evidence.members().toString(),
				evidence.files().toString(), event.version(), assignment.profileHead(), assignment.workbookHead(), member.name(), member.department(), event.id(), id);
		recordSubmission(event.id(), id, user);
		clearDraft(event.id(), user, input.nominationType(), null, id, input.revision());
		return load(event.id(), id).previewFor(event);
	}

	@Transactional
	public int decideBatch(UUID user, String slug, BatchDecision input) {
		var event = access.eventForWrite(user, slug);
		var head = requireHod(event, user);
		if (input.items().isEmpty() || input.items().stream().map(ApprovalSelection::id).distinct().count() != input.items().size())
			throw bad("Select one or more distinct nominations.");
		String comment = decisionComment(input.decision(), input.comment());
		String selection = json.valueToTree(input.items()).toString();
		// Lock only the selected rows, in the same order for overlapping batches.
		var targets = db.query("""
				SELECT n.submitter_id, coalesce(n.roster_hod_id,n.hod_id) AS reviewer_key,
				       n.status, n.revision, selected.revision AS selected_revision
				FROM award_nominations n
				JOIN jsonb_to_recordset(?::jsonb) AS selected(id uuid, revision int) ON selected.id=n.id
				WHERE n.event_id=? AND NOT n.deleted
				ORDER BY n.id FOR UPDATE OF n
				""", (rs, i) -> new ApprovalTarget(rs.getObject("submitter_id", UUID.class),
						rs.getObject("reviewer_key", UUID.class), rs.getString("status"), rs.getInt("revision"),
						rs.getInt("selected_revision")), selection, event.id());
		if (targets.size() != input.items().size()
				|| targets.stream().anyMatch(row -> !mayDecide(event, user, head, row.submitterId(), row.reviewerKey())))
			throw missing();
		access.requireOpen(event, "approval");
		if (targets.stream().anyMatch(row -> !"pending".equals(row.status()) || row.revision() != row.selectedRevision()))
			throw conflict("A selected nomination has changed. Refresh and select the pending nominations again.");

		int processed = db.update("""
				WITH decided AS (
				  UPDATE award_nominations n SET status=?,updated_at=now()
				  FROM jsonb_to_recordset(?::jsonb) AS selected(id uuid, revision int)
				  WHERE n.event_id=? AND n.id=selected.id AND n.revision=selected.revision
				    AND n.status='pending' AND NOT n.deleted
				  RETURNING n.event_id,n.id,n.revision,n.status
				)
				INSERT INTO award_nomination_history(event_id,nomination_id,revision,status,actor_id,comment)
				SELECT event_id,id,revision,status,?,? FROM decided
				""", input.decision(), selection, event.id(), user, comment);
		if (processed != targets.size()) throw conflict("A selected nomination has changed. Refresh and select again.");
		return processed;
	}

	@Transactional
	public Nomination decide(UUID user, String slug, UUID id, Decision input) {
		var event = access.eventForWrite(user, slug);
		var head = requireHod(event, user);
		lock(event.id(), id);
		var current = load(event.id(), id);
		if (!mayDecide(event, user, head, current.submitterId(), current.hodId())) throw missing();
		access.requireOpen(event, "approval");
		String comment = decisionComment(input.decision(), input.comment());
		if (input.revision() != current.revision()) throw conflict("This nomination revision is out of date.");
		if (!current.status().equals("pending")) {
			var last = current.history().get(current.history().size() - 1);
			if (current.status().equals(input.decision()) && comment.equals(last.path("comment").asText("")))
				return current.previewFor(event);
			throw conflict("This revision already has a decision.");
		}
		db.update("UPDATE award_nominations SET status=?,updated_at=now() WHERE event_id=? AND id=?",
				input.decision(), event.id(), id);
		db.update("""
				INSERT INTO award_nomination_history(event_id,nomination_id,revision,status,actor_id,comment)
				VALUES(?,?,?,?,?,?)
				""", event.id(), id, input.revision(), input.decision(), user, comment);
		return load(event.id(), id).previewFor(event);
	}

	private static String decisionComment(String decision, String rawComment) {
		if (!"approved".equals(decision) && !"rejected".equals(decision)) throw bad("Choose approve or return.");
		String comment = rawComment == null ? "" : rawComment.strip();
		if ("rejected".equals(decision) && comment.isEmpty()) throw bad("Give a reason for returning this nomination.");
		return comment;
	}

	private void recordSubmission(UUID event, UUID id, UUID user) {
		db.update("""
				INSERT INTO award_nomination_history(event_id,nomination_id,revision,status,actor_id,submitted_snapshot)
				SELECT event_id,id,revision,status,?,to_jsonb(n) FROM award_nominations n WHERE event_id=? AND id=?
				""", user, event, id);
	}

	private boolean sameSubmission(Nomination n, Submission input, Evidence evidence) {
		return n.title().equals(input.title().strip()) && n.trackId().equals(input.trackId())
				&& n.answers().equals(evidence.answers())
				&& Objects.equals(n.formats(), evidence.formats().isEmpty() ? null : evidence.formats());
	}

	private record Assignment(AwardWorkflowAccess.Member employee, AwardWorkflowAccess.Member head) {
		UUID profileHead() { return head == null || head.imported() ? null : head.profileId(); }
		UUID workbookHead() { return head != null && head.imported() ? head.profileId() : null; }
	}

	private Assignment author(AwardDirectory.Event event, UUID user) {
		var member = access.member(event, user);
		if (member == null || !member.nominee()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Nomination access is required.");
		var hod = member.hodId() == null ? null : access.byKey(event.id(), member.hodId());
		if (hod == null && event.canManage()) return new Assignment(member, null);
		if (hod == null || !hod.hod() || ((user.equals(member.hodId()) || member.isRosterHead(member.hodId()))
				&& !(member.allowSelfApproval() && hod.imported() && member.profileId().equals(member.hodId()))))
			throw bad("Ask the organiser to assign an eligible HoD before submitting.");
		return new Assignment(member, hod);
	}

	private AwardWorkflowAccess.Member requireHod(AwardDirectory.Event event, UUID user) {
		var member = access.member(event, user);
		if (member == null || !member.hod()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Event HoD access is required.");
		return member;
	}

	private static boolean mayDecide(AwardDirectory.Event event, UUID user, AwardWorkflowAccess.Member head,
			UUID submitterId, UUID reviewerKey) {
		boolean assignedHead = head.isRosterHead(reviewerKey);
		if (!event.canManage() && !user.equals(reviewerKey) && !assignedHead) return false;
		return !user.equals(submitterId) || (head.allowSelfApproval() && assignedHead);
	}

	private List<AwardDefinition.Field> fields(AwardDefinition d, String type) {
		if (!Set.of("team", "individual").contains(type) || !(d.nominationType().equals("both") || d.nominationType().equals(type)))
			throw bad("Choose an enabled nomination type.");
		return d.forms().getOrDefault(type, List.of());
	}

	private void requireTrack(AwardDirectory.Event event, String trackId) {
		if (event.definition().tracks().stream().noneMatch(t -> t.id().equals(trackId)))
			throw bad("Choose a track from this event.");
	}

	private Evidence validate(AwardDirectory.Event event, UUID user, Submission input) {
		if (INVISIBLE_TEXT.matcher(input.title()).matches()) throw bad("Enter a nomination title.");
		var fields = fields(event.definition(), input.nominationType());
		var titleField = fields.stream().filter(AwardDefinition.Field::isNominationTitle)
				.filter(field -> !Boolean.TRUE.equals(field.ownerOnly())).findFirst().orElse(null);
		if (titleField != null && titleField.maxCharacters() != null && input.title().length() > titleField.maxCharacters())
			throw bad("Character limit exceeded for " + titleField.label());
		requireTrack(event, input.trackId());
		var answers = input.answers();
		var validKeys = new HashSet<String>();
		var formats = input.formats();
		var evidence = new Evidence(json.createObjectNode(), json.createObjectNode(), json.createObjectNode(), json.createObjectNode());
		for (var field : fields) {
			validKeys.add(field.key());
			var value = answers.path(field.key());
			if (value.isMissingNode() || value.isNull() || (value.isTextual() && INVISIBLE_TEXT.matcher(value.textValue()).matches())
					|| (value.isArray() && value.isEmpty() && "members".equals(field.type()))) {
				if (field.required()) throw bad("Required: " + field.label());
				continue;
			}
			if (field.type().equals("members")) {
				if (!value.isArray()) throw bad("Select members for " + field.label());
				var ids = new LinkedHashSet<UUID>();
				boolean coreMembers = "team".equals(input.nominationType()) && "core_members".equals(field.key());
				var manualEntries = new HashSet<String>();
				var members = evidence.answers().putArray(field.key());
				for (var node : value) {
					if (coreMembers && node.isTextual()) {
						String entry = node.textValue().strip();
						if (!UUID_TEXT.matcher(entry).matches()) {
							if (INVISIBLE_TEXT.matcher(entry).matches()) throw bad("Enter a core team member name.");
							if (!manualEntries.add(entry)) throw bad("Enter each member only once.");
							members.add(entry);
							continue;
						}
					}
					UUID profile = uuid(node);
					var person = access.selectedPerson(event.id(), profile);
					if (person == null) throw bad("Choose members from this event roster.");
					profile = person.profileId();
					if (!ids.add(profile)) throw bad("Select each member only once.");
					evidence.members().put(profile.toString(), coreMembers
							? access.selectedCoreMemberLabel(event.id(), person) : person.name());
					members.add(profile.toString());
				}
				continue;
			}
			if (!value.isTextual()) throw bad("Invalid answer for " + field.label());
			String answer = value.textValue().strip();
			if (Boolean.TRUE.equals(field.ownerOnly()) && field.isNominationTitle() && answer.equals(input.title().strip()))
				throw bad("Use a separate public nomination title for this form.");
			switch (field.type()) {
				case "text", "richText" -> {
					if (field.maxCharacters() != null && value.textValue().length() > field.maxCharacters())
						throw bad("Character limit exceeded for " + field.label());
					if (field.maxWords() != null && WORD.matcher(answer).results().limit(field.maxWords() + 1L).count() > field.maxWords())
						throw bad("Word limit exceeded for " + field.label());
				}
				case "select" -> {
					if (!field.options().contains(answer)) throw bad("Choose a listed option for " + field.label());
				}
				case "image", "attachment" -> {
					var stored = file(event.id(), uuid(value));
					if (!user.equals(stored.owner()) || !input.nominationType().equals(stored.type()) || !field.key().equals(stored.key()))
						throw bad("Choose your own upload for " + field.label());
					answer = stored.id().toString();
					evidence.files().put(answer, stored.name());
				}
				default -> throw bad("Unsupported field type.");
			}
			evidence.answers().put(field.key(), answer);
			if (formats != null && formats.has(field.key()) && field.type().equals("richText")) {
				var format = formats.get(field.key());
				if (!NominationFormatting.plainText(format).equals(answer))
					throw bad("The text and formatting do not match for " + field.label());
				evidence.formats().set(field.key(), format);
			}
		}
		answers.fieldNames().forEachRemaining(key -> {
			if (!validKeys.contains(key)) throw bad("Unknown field for this form: " + key);
		});
		if (formats != null && formats.size() != evidence.formats().size())
			throw bad("Formatting is allowed only for completed long-text fields.");
		return evidence;
	}

	/** Uploads are private to the submitting profile until a validated nomination references the file. */
	@Transactional(rollbackFor = IOException.class)
	public Uploaded upload(UUID user, String slug, String type, String key, UUID nomination, MultipartFile upload) throws IOException {
		var event = access.eventForWrite(user, slug);
		author(event, user);
		if (nomination != null) {
			var existing = load(event.id(), nomination);
			if (!user.equals(existing.submitterId())) throw missing();
			if (!existing.status().equals("rejected") || !existing.nominationType().equals(type)) throw conflict("Choose the rejected nomination.");
		}
		access.requireOpen(event, nomination == null ? "nomination" : "resubmission");
		var field = fields(event.definition(), type).stream().filter(f -> f.key().equals(key))
				.findFirst().orElseThrow(() -> bad("Unknown nomination field."));
		if (!Set.of("image", "attachment").contains(field.type())) throw bad("This field does not accept files.");
		int maxMiB = field.type().equals("attachment") && field.maxFileMiB() != null ? field.maxFileMiB() : 10;
		if (upload.isEmpty() || upload.getSize() > maxMiB * MIB) throw bad("Choose a file of up to " + maxMiB + " MiB.");
		String mime;
		try (var stream = upload.getInputStream()) { mime = detector.detect(stream); }
		var allowed = field.type().equals("image") ? IMAGES : type.equals("team") ? TEAM_DOCUMENTS : Set.of("application/pdf");
		if (!allowed.contains(mime) || (Boolean.FALSE.equals(field.allowArchives()) && mime.equals("application/zip")))
			throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported file format for this field.");
		String name = Optional.ofNullable(upload.getOriginalFilename()).orElse("").replace('\\','/');
		name = name.substring(name.lastIndexOf('/') + 1).strip();
		if (name.isBlank() || name.length() > 255 || name.chars().anyMatch(Character::isISOControl)) throw bad("Choose a valid file name.");
		var id = UUID.randomUUID();
		String object = "award-events/" + event.id() + "/" + user + "/" + id;
		db.update("""
				INSERT INTO award_nomination_files(event_id,id,owner_id,nomination_type,field_key,display_name,object_key)
				VALUES(?,?,?,?,?,?,?)
				""", event.id(), id, user, type, key, name, object);
		storage.ensureBucketExists(bucket);
		TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
			@Override public void afterCompletion(int status) {
				if (status == STATUS_ROLLED_BACK) storage.delete(bucket, object);
			}
		});
		try (var stream = upload.getInputStream()) { storage.upload(bucket, object, stream, upload.getSize(), mime); }
		return new Uploaded(id, name);
	}

	public String fileUrl(UUID user, String slug, UUID id) {
		var event = access.event(user, slug);
		var stored = file(event.id(), id);
		if (!user.equals(stored.owner())) {
			var bound = db.query(ROWS + """
					WHERE n.event_id=? AND n.submitter_id IS NOT DISTINCT FROM ? AND n.nomination_type=?
					  AND NOT n.deleted AND jsonb_exists(n.file_names, ?)
					""", this::row, event.id(), stored.owner(), stored.type(), id.toString());
			if (bound.isEmpty()) throw missing();
			visible(user, event, bound.get(0));
		}
		return storage.presignedDownloadUrl(bucket, stored.objectKey(), 300);
	}

	private FileInfo file(UUID event, UUID id) {
		return db.query("SELECT * FROM award_nomination_files WHERE event_id=? AND id=?",
				(rs,i) -> new FileInfo(id, rs.getObject("owner_id", UUID.class), rs.getString("nomination_type"),
						rs.getString("field_key"), rs.getString("display_name"), rs.getString("object_key")), event, id)
				.stream().findFirst().orElseThrow(ConfiguredNominations::missing);
	}

	private UUID uuid(JsonNode node) {
		if (node.isTextual()) {
			try {
				var id = UUID.fromString(node.textValue());
				if (id.toString().equalsIgnoreCase(node.textValue())) return id;
			} catch (IllegalArgumentException ignored) { /* Report the same field error as other non-UUID values. */ }
		}
		throw bad("Select a valid event member or uploaded file.");
	}

	private void lock(UUID event, UUID id) {
		// Let a concurrent transaction finish before reading its latest row and approval history.
		if (db.queryForList("SELECT id FROM award_nominations WHERE event_id=? AND id=? AND NOT deleted FOR UPDATE", UUID.class, event, id).isEmpty()) throw missing();
	}

	private Nomination load(UUID event, UUID id) {
		return db.query(ROWS + " WHERE n.event_id=? AND n.id=? AND NOT n.deleted", this::row, event, id).stream()
				.findFirst().orElseThrow(ConfiguredNominations::missing);
	}

	private Nomination row(ResultSet rs, int index) throws SQLException {
		try {
			var answers = (ObjectNode) json.readTree(rs.getString("answers"));
			var formats = answers.remove(FORMATS_KEY);
			return new Nomination(rs.getObject("id", UUID.class), rs.getString("nomination_type"), rs.getString("track_id"),
					rs.getString("title"), rs.getString("department"), rs.getObject("submitter_id", UUID.class),
					rs.getString("submitter_name"), rs.getObject("reviewer_key", UUID.class), rs.getString("status"), rs.getInt("revision"),
					answers, json.readTree(rs.getString("member_names")), json.readTree(rs.getString("file_names")),
					json.readTree(rs.getString("history")), rs.getObject("created_at", OffsetDateTime.class), rs.getObject("updated_at", OffsetDateTime.class),
					null, formats);
		} catch (JsonProcessingException e) { throw new SQLException("Invalid stored nomination.", e); }
	}

	private static ResponseStatusException bad(String msg) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
	private static ResponseStatusException conflict(String msg) { return new ResponseStatusException(HttpStatus.CONFLICT, msg); }
	private static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND); }
}
