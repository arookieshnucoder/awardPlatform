package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.award.ConfiguredNominations.ApprovalSelection;
import wtf.hackhub.application.award.ConfiguredNominations.BatchDecision;
import wtf.hackhub.application.award.ConfiguredNominations.Decision;
import wtf.hackhub.application.award.ConfiguredNominations.DraftInput;
import wtf.hackhub.application.award.ConfiguredNominations.Nomination;
import wtf.hackhub.application.award.ConfiguredNominations.Submission;
import wtf.hackhub.application.storage.StoragePort;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ConfiguredNominationsIT extends PostgresIntegrationTest {
	@Autowired ConfiguredNominations nominations;
	@Autowired AwardDirectory directory;
	@Autowired AwardWorkflowAccess access;
	@Autowired ObjectMapper json;
	@MockBean StoragePort storage;
	UUID owner, author, hod, otherHod, voter;
	String slug;

	@BeforeEach
	void setUpNominationEvent() throws Exception {
		owner = profile("owner", "admin");
		grantAwardCreation(owner);
		author = profile("author", "participant");
		hod = profile("hod", "participant");
		otherHod = profile("otherhod", "participant");
		voter = profile("voter", "participant");
		slug = createEvent();
	}

	private UUID profile(String name, String role) {
		return UUID.fromString(insertProfile(name + "@example.test", name, role));
	}

	private String createEvent() throws Exception {
		return createEvent(false);
	}

	private String createEvent(boolean multiple, ObjectNode... extraTeamFields) throws Exception {
		var input = (ObjectNode) json.readTree("""
				{"title":{"en":"Workflow QA"},"organizer":"Test","timezone":"Asia/Shanghai",
				 "nominationType":"both","poolMode":"separate","tracks":[{"id":"customer","name":{"en":"Customer"},"description":{"en":"Customer outcomes"}}],
				 "windows":{"nomination":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				   "approval":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				   "voting":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				   "scoring":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				   "resubmission":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"}},
				 "forms":{"team":[
				   {"key":"summary","label":"Summary","type":"richText","required":true,"maxWords":2},
				   {"key":"choice","label":"Choice","type":"select","required":false,"options":["Choice A","Choice B"]},
				   {"key":"members","label":"Core members","type":"members","required":false},
				   {"key":"photo","label":"Photo","type":"image","required":false},
				   {"key":"file","label":"Document","type":"attachment","required":false}
				 ]}}
				""");
		for (var field : extraTeamFields) input.withObject("/forms").withArray("team").add(field);
		if (multiple) {
			input.put("allowMultipleNominations", true);
			var track = input.withArray("tracks").addObject().put("id", "innovation");
			track.putObject("name").put("en", "Innovation");
			track.putObject("description").put("en", "Innovation outcomes");
		}
		String path = "test-" + UUID.randomUUID();
		var event = directory.create(owner, path, json.treeToValue(input, AwardDefinition.class));
		directory.publish(owner, path, event.version());
		for (var head : new UUID[]{hod, otherHod})
			jdbc.update("INSERT INTO award_event_members(event_id,profile_id,is_hod) VALUES(?,?,true)", event.id(), head);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,hod_id,department,can_nominate) VALUES(?,?,?,'D1',true)",
				event.id(), author, hod);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,department,can_vote) VALUES(?,?,'D2',true)", event.id(), voter);
		return path;
	}

	private ObjectNode answers() { return json.createObjectNode().put("summary", "Project summary"); }
	private Submission team(ObjectNode answers, Integer revision) {
		return new Submission("team", "customer", "Team project", answers, revision);
	}
	private void error(HttpStatus status, org.junit.jupiter.api.function.Executable action) {
		assertThat(assertThrows(ResponseStatusException.class, action).getStatusCode()).isEqualTo(status);
	}

	@ParameterizedTest
	@ValueSource(strings = {"approved", "rejected"})
	void batchChecksEveryRevisionAndPermissionBeforeWritingDecisions(String decision) throws Exception {
		slug = createEvent(true);
		var first = nominations.submit(author, slug, team(answers(), null));
		var second = nominations.submit(author, slug, team(answers(), null));
		var firstSelection = new ApprovalSelection(first.id(), first.revision());
		String comment = "rejected".equals(decision) ? "Clarify the evidence" : "";
		var batch = new BatchDecision(List.of(firstSelection, new ApprovalSelection(second.id(), second.revision())), decision, comment);
		var stale = new BatchDecision(List.of(firstSelection, new ApprovalSelection(second.id(), second.revision() + 1)), decision, comment);

		error(HttpStatus.CONFLICT, () -> nominations.decideBatch(hod, slug, stale));
		error(HttpStatus.NOT_FOUND, () -> nominations.decideBatch(otherHod, slug, batch));
		error(HttpStatus.BAD_REQUEST, () -> nominations.decideBatch(hod, slug, new BatchDecision(List.of(firstSelection, firstSelection), decision, comment)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.decideBatch(hod, slug, new BatchDecision(batch.items(), "rejected", "  ")));
		assertThat(nominations.approvals(hod, slug)).hasSize(2).allMatch(n -> n.status().equals("pending") && n.history().size() == 1);

		assertThat(nominations.decideBatch(hod, slug, batch)).isEqualTo(2);
		// A repeated request must never write the decisions a second time.
		error(HttpStatus.CONFLICT, () -> nominations.decideBatch(hod, slug, batch));
		assertThat(nominations.approvals(hod, slug)).hasSize(2).allSatisfy(n -> {
			assertThat(n.status()).isEqualTo(decision);
			assertThat(n.history()).hasSize(2);
			assertThat(n.history().get(1).path("actorId").asText()).isEqualTo(hod.toString());
			assertThat(n.history().get(1).path("comment").asText()).isEqualTo(comment);
		});
	}

	@Test
	void onlyTheEventCreatorSeesRestrictedAnswersInSubmittedPreviews() throws Exception {
		slug = createEvent(false, json.createObjectNode().put("key", "team_name").put("label", "Internal team name")
				.put("type", "text").put("required", true).put("ownerOnly", true));
		var event = directory.get(owner, slug);
		var delegate = profile("delegate", "participant");
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,is_admin) VALUES(?,?,true)", event.id(), delegate);
		jdbc.update("UPDATE award_event_members SET can_score=true WHERE event_id=? AND profile_id=?", event.id(), otherHod);

		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(answers(), null)));
		var restricted = answers().put("team_name", "Private team name");
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug,
				new Submission("team", "customer", "Private team name", restricted, null)));
		var submitted = nominations.submit(author, slug, team(restricted, null));
		var id = submitted.id();
		assertThat(submitted.title()).isEqualTo("Team project");
		assertThat(submitted.answers()).isEqualTo(answers());
		assertThat(nominations.mine(author, slug).getFirst().answers()).isEqualTo(answers());
		assertThat(nominations.approvals(hod, slug).getFirst().answers()).isEqualTo(answers());
		assertThat(nominations.approvals(owner, slug).getFirst().answers()).isEqualTo(restricted);
		assertThat(nominations.detail(delegate, slug, id).answers()).isEqualTo(answers());
		assertThat(nominations.decide(hod, slug, id, new Decision(1, "rejected", "Please revise")).answers())
				.isEqualTo(answers());
		assertThat(nominations.forResubmission(author, slug, id).answers()).isEqualTo(restricted);
		error(HttpStatus.NOT_FOUND, () -> nominations.forResubmission(hod, slug, id));
		nominations.resubmit(author, slug, id, team(restricted, 1));
		nominations.decide(hod, slug, id, new Decision(2, "approved", ""));
		assertThat(nominations.detail(voter, slug, id).answers()).isEqualTo(answers());
		assertThat(nominations.detail(otherHod, slug, id).answers()).isEqualTo(answers());
		assertThat(nominations.detail(owner, slug, id).answers()).isEqualTo(restricted);
	}

	@Test
	void privateDraftsSurviveFailedSubmissionAndAreConsumedOnlyOnTheMatchingSuccessfulSubmission() throws Exception {
		slug = createEvent(true);
		var draft = json.createObjectNode().put("title", "Unfinished").put("trackId", "customer");
		draft.putObject("answers");
		var otherDraft = draft.deepCopy().put("title", "Second draft").put("trackId", "innovation");
		int version = directory.get(author, slug).version();
		var input = new DraftInput(version, draft);
		assertThat(nominations.saveDraft(author, slug, "team", "customer", null, null, input).payload()).isEqualTo(draft);
		assertThat(nominations.saveDraft(author, slug, "team", "innovation", null, null, new DraftInput(version, otherDraft)).payload()).isEqualTo(otherDraft);
		error(HttpStatus.BAD_REQUEST, () -> nominations.saveDraft(author, slug, "team", "innovation", null, null, input));
		assertThat(nominations.draft(author, slug, "team", "customer", null, null).payload()).isEqualTo(draft);
		assertThat(nominations.draft(owner, slug, "team", "customer", null, null).payload()).isNull();
		assertThat(nominations.draft(author, slug, "individual", "customer", null, null).payload()).isNull();
		assertThat(nominations.mine(author, slug)).isEmpty();
		assertThat(nominations.approvals(hod, slug)).isEmpty();
		assertThat(nominations.manage(owner, slug)).isEmpty();
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(json.createObjectNode(), null)));
		assertThat(nominations.draft(author, slug, "team", "customer", null, null).payload()).isEqualTo(draft);
		var submitted = nominations.submit(author, slug, team(answers(), null));
		assertThat(submitted.status()).isEqualTo("pending");
		assertThat(nominations.draft(author, slug, "team", "customer", null, null).payload()).isNull();
		assertThat(nominations.draft(author, slug, "team", "innovation", null, null).payload()).isEqualTo(otherDraft);

		nominations.decide(hod, slug, submitted.id(), new Decision(1, "rejected", "Please update"));
		nominations.saveDraft(author, slug, "team", null, submitted.id(), 1, new DraftInput(version, otherDraft));
		assertThat(nominations.draft(author, slug, "team", null, submitted.id(), 1).payload()).isEqualTo(otherDraft);
		assertThat(nominations.detail(hod, slug, submitted.id()).answers()).isEqualTo(answers());
		error(HttpStatus.NOT_FOUND, () -> nominations.draft(owner, slug, "team", null, submitted.id(), 1));
		assertThat(nominations.resubmit(author, slug, submitted.id(), team(answers(), 1)).revision()).isEqualTo(2);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_nomination_drafts WHERE source_id=?", Integer.class, submitted.id())).isZero();
		assertThat(nominations.draft(author, slug, "team", "innovation", null, null).payload()).isEqualTo(otherDraft);
	}

	@Test
	void formattedLongTextRoundTripsAndParticipatesInIdempotentSubmission() throws Exception {
		var formats = (ObjectNode) json.readTree("""
				{"summary":[{"runs":[{"text":"Project","bold":true},{"text":" summary"}]}]}
				""");
		var input = new Submission("team", "customer", "Team project", answers(), null, formats);
		var sent = nominations.submit(author, slug, input);
		assertThat(sent.answers()).isEqualTo(answers());
		assertThat(nominations.approvals(hod, slug).getFirst().formats()).isEqualTo(formats);
		assertThat(nominations.submit(author, slug, input).id()).isEqualTo(sent.id());
		error(HttpStatus.CONFLICT, () -> nominations.submit(author, slug, team(answers(), null)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug,
				new Submission("team", "customer", "Team project", answers().put("summary", "Different text"), null, formats)));
		var misplaced = json.createObjectNode();
		misplaced.set("choice", formats.get("summary"));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug,
				new Submission("team", "customer", "Team project", answers().put("choice", "Choice A"), null, misplaced)));
	}

	@Test
	void multipleNominationsOnTheSameAndDifferentTracksStillDeduplicateRetries() throws Exception {
		var event = createEvent(true);
		var first = new Submission("team", "customer", "First project", answers(), null, null, UUID.randomUUID());
		var second = new Submission("team", "customer", "Second project", answers(), null, null, UUID.randomUUID());
		var third = new Submission("team", "innovation", "Third project", answers(), null);
		var added = nominations.submit(author, event, first);
		assertThat(nominations.submit(author, event, first).id()).isEqualTo(added.id());
		var secondId = nominations.submit(author, event, second).id();
		var thirdId = nominations.submit(author, event, third).id();
		assertThat(nominations.approvals(hod, event)).extracting(Nomination::id)
				.containsExactlyInAnyOrder(added.id(), secondId, thirdId);
		error(HttpStatus.CONFLICT, () -> nominations.submit(author, event,
				new Submission("team", "innovation", "New content", answers(), null, null, first.submissionId())));
		nominations.softDelete(owner, event, secondId);
		assertThat(nominations.mine(author, event)).extracting(Nomination::id).containsExactlyInAnyOrder(added.id(), thirdId);
		assertThat(nominations.detail(author, event, added.id()).history()).hasSize(1);
	}

	@Test
	void softDeletionRetainsTheOriginalSubmissionAndReleasesItsTypeSlot() {
		var submitted = nominations.submit(author, slug, team(answers(), null));
		nominations.softDelete(owner, slug, submitted.id());
		assertThat(nominations.mine(author, slug)).isEmpty();
		assertThat(nominations.approvals(hod, slug)).isEmpty();
		assertThat(nominations.submissionSlots(author, slug)).isEmpty();
		error(HttpStatus.NOT_FOUND, () -> nominations.detail(author, slug, submitted.id()));
		var newInput = team(answers().put("summary", "Replacement nomination"), null);
		var replacement = nominations.submit(author, slug, newInput);
		assertThat(replacement.id()).isNotEqualTo(submitted.id());
		assertThat(replacement.revision()).isEqualTo(1);
		assertThat(nominations.submit(author, slug, newInput).id()).isEqualTo(replacement.id());
		assertThat(nominations.mine(author, slug)).extracting("id").containsExactly(replacement.id());
		assertThat(nominations.submissionSlots(author, slug)).containsExactly(new ConfiguredNominations.SubmissionSlot("team", false));
		error(HttpStatus.CONFLICT, () -> nominations.submit(author, slug, team(answers(), null)));
		assertThat(jdbc.queryForObject("SELECT answers::text FROM award_nominations WHERE id=?",
				String.class, submitted.id())).contains("Project summary");
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_nomination_history WHERE nomination_id=?",
				Integer.class, submitted.id())).isEqualTo(1);
	}

	@Test
	void eventManagerSeesOwnAndAssignedNominationsWithoutGainingSelfApproval() throws Exception {
		var own = nominations.submit(owner, slug, team(answers(), null));
		var assigned = nominations.submit(author, slug, team(answers(), null));
		var archived = nominations.submit(owner, slug,
				new Submission("individual", "customer", "Archived", json.createObjectNode(), null));
		nominations.softDelete(owner, slug, archived.id());
		nominations.submit(owner, createEvent(), team(answers(), null));

		assertThat(nominations.approvals(owner, slug))
				.extracting(Nomination::id, Nomination::canDecide)
				.containsExactlyInAnyOrder(tuple(own.id(), false), tuple(assigned.id(), true));
		assertThat(nominations.approvals(hod, slug)).extracting(Nomination::id).containsExactly(assigned.id());
		assertThat(nominations.approvals(otherHod, slug)).isEmpty();
		error(HttpStatus.NOT_FOUND, () -> nominations.decide(owner, slug, own.id(), new Decision(1, "approved", null)));
		assertThat(nominations.decide(owner, slug, assigned.id(), new Decision(1, "approved", null)).status())
				.isEqualTo("approved");
		assertThat(nominations.approvals(owner, slug)).extracting(Nomination::status).containsExactly("pending", "approved");
	}

	@Test
	void assignedHeadIsFrozenPerRevisionAndOnlyApprovedMaterialReachesTheVoter() {
		var submitted = nominations.submit(author, slug, team(answers(), null));
		assertThat(submitted.status()).isEqualTo("pending");
		var id = submitted.id();
		assertThat(nominations.mine(author, slug)).extracting("id").containsExactly(id);
		assertThat(nominations.approvals(hod, slug)).extracting("id").containsExactly(id);
		assertThat(nominations.approvals(otherHod, slug)).isEmpty();
		error(HttpStatus.NOT_FOUND, () -> nominations.detail(voter, slug, id));
		error(HttpStatus.NOT_FOUND, () -> nominations.decide(otherHod, slug, id, new Decision(1,"approved",null)));
		error(HttpStatus.FORBIDDEN, () -> nominations.decide(voter, slug, id, new Decision(1,"approved",null)));
		assertThat(nominations.approvals(owner, slug)).extracting("id").containsExactly(id);
		error(HttpStatus.BAD_REQUEST, () -> nominations.decide(hod, slug, id, new Decision(1,"rejected"," ")));
		jdbc.update("UPDATE award_event_members SET hod_id=? WHERE event_id=? AND profile_id=?", otherHod,
				access.event(author, slug).id(), author);
		var returned = nominations.decide(hod, slug, id, new Decision(1,"rejected","Add evidence"));
		assertThat(returned.history().get(1).path("comment").asText()).isEqualTo("Add evidence");
		var update = team(answers().put("summary","Revised evidence"), 1);
		var next = nominations.resubmit(author, slug, id, update);
		assertThat(next.revision()).isEqualTo(2);
		assertThat(next.hodId()).isEqualTo(otherHod);
		assertThat(nominations.resubmit(author, slug, id, update)).isEqualTo(next);
		error(HttpStatus.CONFLICT, () -> nominations.decide(otherHod, slug, id, new Decision(1,"approved",null)));
		error(HttpStatus.NOT_FOUND, () -> nominations.decide(hod, slug, id, new Decision(2,"approved",null)));
		var approved = nominations.decide(otherHod, slug, id, new Decision(2,"approved","Ready"));
		assertThat(approved.history()).hasSize(4);
		assertThat(nominations.decide(otherHod, slug, id, new Decision(2,"approved","Ready"))).isEqualTo(approved);
		assertThat(nominations.detail(voter, slug, id).history()).isEmpty();
		assertThat(nominations.detail(voter, slug, id).answers()).isEqualTo(update.answers());
		var event = access.event(author, slug);
		jdbc.update("UPDATE award_event_members SET can_vote=false,can_score=true WHERE event_id=? AND profile_id=?", event.id(), voter);
		assertThat(nominations.detail(voter, slug, id).history()).isEmpty();
		jdbc.update("UPDATE award_event_versions SET definition=definition #- '{windows,scoring}' WHERE event_id=?", event.id());
		error(HttpStatus.CONFLICT, () -> nominations.detail(voter, slug, id));
	}

	@Test
	void parallelSubmissionsCreateOneRevisionAndAConflictingSubmissionIsRejected() throws Exception {
		var start = new CountDownLatch(1);
		Callable<UUID> submit = () -> {
			start.await(5, TimeUnit.SECONDS);
			return nominations.submit(author, slug, team(answers(), null)).id();
		};
		try (var pool = Executors.newFixedThreadPool(2)) {
			var a = pool.submit(submit);
			var b = pool.submit(submit);
			start.countDown();
			assertThat(a.get(15, TimeUnit.SECONDS)).isEqualTo(b.get(15, TimeUnit.SECONDS));
		}
		assertThat(nominations.mine(author, slug)).singleElement().satisfies(n -> assertThat(n.history()).hasSize(1));
		error(HttpStatus.CONFLICT, () -> nominations.submit(author, slug, team(answers().put("summary","Other"), null)));
		assertThat(nominations.submit(author, slug, new Submission("individual","customer","Individual",json.createObjectNode(),null)).status()).isEqualTo("pending");
		assertThat(nominations.submit(author, createEvent(), team(answers(), null)).status()).isEqualTo("pending");
	}

	@Test
	void racingDecisionsPermitOneOutcomeForOneRevision() throws Exception {
		var n = nominations.submit(author,slug,team(answers(),null));
		var start = new CountDownLatch(1);
		try (var pool = Executors.newFixedThreadPool(2)) {
			var approve = pool.submit(() -> decideAfter(start, n.id(), "approved"));
			var reject = pool.submit(() -> decideAfter(start, n.id(), "rejected"));
			start.countDown();
			assertThat(java.util.List.of(approve.get(15,TimeUnit.SECONDS), reject.get(15,TimeUnit.SECONDS)))
					.containsExactlyInAnyOrder(HttpStatus.OK, HttpStatus.CONFLICT);
		}
		assertThat(nominations.detail(author,slug,n.id()).history()).hasSize(2);
	}

	private HttpStatus decideAfter(CountDownLatch start, UUID id, String outcome) throws InterruptedException {
		start.await(5, TimeUnit.SECONDS);
		try {
			nominations.decide(hod,slug,id,new Decision(1,outcome,"Reviewed"));
			return HttpStatus.OK;
		} catch (ResponseStatusException failure) {
			return HttpStatus.valueOf(failure.getStatusCode().value());
		}
	}

	@Test
	void approvalAndResubmissionHaveTheirOwnServerWindows() {
		var n = nominations.submit(author,slug,team(answers(),null));
		var event = access.event(author,slug);
		jdbc.update("UPDATE award_event_versions SET definition=jsonb_set(definition,'{windows,approval,closesAt}',to_jsonb('2021-01-01T00:00:00Z'::text)) WHERE event_id=?",event.id());
		error(HttpStatus.CONFLICT, () -> nominations.decide(hod,slug,n.id(),new Decision(1,"approved",null)));
		jdbc.update("UPDATE award_event_versions SET definition=jsonb_set(definition,'{windows,approval,closesAt}',to_jsonb('2100-01-01T00:00:00Z'::text)) #- '{windows,resubmission}' WHERE event_id=?",event.id());
		nominations.decide(hod,slug,n.id(),new Decision(1,"rejected","Clarify evidence"));
		error(HttpStatus.CONFLICT, () -> nominations.resubmit(author,slug,n.id(),team(answers(),1)));
		assertThat(nominations.detail(author,slug,n.id()).history()).hasSize(2);
	}

	@Test
	void validatesDynamicFieldsAndRefusesUnknownRosterMembersOrClosedWrites() {
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(json.createObjectNode(), null)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(answers().put("summary","one two three"), null)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(answers().put("choice","not configured"), null)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(answers().put("unexpected","value"), null)));
		var values = answers();
		values.putArray("members").add(owner.toString());
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(values, null)));
		values.putArray("members").add(voter.toString()).add(voter.toString());
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(values, null)));
		error(HttpStatus.NOT_FOUND, () -> nominations.submit(author,"bdcn-digital-pioneer-2026", team(answers(), null)));
		error(HttpStatus.FORBIDDEN, () -> nominations.submit(voter, slug, team(answers(), null)));
		var event = access.event(author, slug);
		jdbc.update("UPDATE award_event_versions SET definition=definition #- '{windows,nomination}' WHERE event_id=?", event.id());
		error(HttpStatus.CONFLICT, () -> nominations.submit(author, slug, team(answers(), null)));
		assertThat(nominations.mine(author, slug)).isEmpty();
	}

	@Test
	void attachmentSizeAcceptsTheExactLimitAndRejectsEmptyOrOneByteOver() throws Exception {
		int maximum = 10 * 1024 * 1024;
		byte[] pdfHeader = "%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII);
		byte[] exact = java.util.Arrays.copyOf(pdfHeader, maximum);
		byte[] oversized = java.util.Arrays.copyOf(pdfHeader, maximum + 1);
		var empty = new MockMultipartFile("file", "empty.pdf", "application/pdf", new byte[0]);
		var tooLarge = new MockMultipartFile("file", "oversized.pdf", "application/pdf", oversized);
		error(HttpStatus.BAD_REQUEST, () -> nominations.upload(author,slug,"team","file",null,empty));
		error(HttpStatus.BAD_REQUEST, () -> nominations.upload(author,slug,"team","file",null,tooLarge));
		verifyNoInteractions(storage);
		var maximumFile = new MockMultipartFile("file", "maximum.pdf", "application/pdf", exact);
		assertThat(nominations.upload(author,slug,"team","file",null,maximumFile).name()).isEqualTo("maximum.pdf");
		verify(storage).upload(eq("hackhub-award-nominations"),anyString(),any(),eq((long) maximum),eq("application/pdf"));
	}

	@Test
	void verifiesFileTypeOwnershipAndEventScopeBeforeBindingOrSigning() throws Exception {
		var pdf = new MockMultipartFile("file","evidence.pdf","application/octet-stream","%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII));
		error(HttpStatus.UNSUPPORTED_MEDIA_TYPE, () -> nominations.upload(author,slug,"team","photo",null,pdf));
		var uploaded = nominations.upload(author,slug,"team","file",null,pdf);
		String key = uploaded.id().toString();
		verify(storage).upload(eq("hackhub-award-nominations"),contains(key),any(),eq(pdf.getSize()),eq("application/pdf"));
		when(storage.presignedDownloadUrl(eq("hackhub-award-nominations"),contains(key),eq(300))).thenReturn("/signed/file");
		assertThat(nominations.fileUrl(author,slug,uploaded.id())).isEqualTo("/signed/file");
		error(HttpStatus.NOT_FOUND, () -> nominations.fileUrl(hod,slug,uploaded.id()));
		String otherEvent = createEvent();
		error(HttpStatus.NOT_FOUND, () -> nominations.submit(author, otherEvent, team(answers().put("file",key), null)));
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(author, slug, team(answers().put("photo",key), null)));
		var event = access.event(author,slug);
		jdbc.update("UPDATE award_event_members SET can_nominate=true,hod_id=? WHERE event_id=? AND profile_id=?",hod,event.id(),voter);
		error(HttpStatus.BAD_REQUEST, () -> nominations.submit(voter, slug, team(answers().put("file", key), null)));
		var evidence = answers().put("file",key);
		evidence.putArray("members").add(voter.toString());
		var submission = nominations.submit(author, slug, team(evidence, null));
		assertThat(submission.fileNames().path(key).asText()).isEqualTo("evidence.pdf");
		assertThat(submission.memberNames().path(voter.toString()).asText()).isEqualTo("voter");
		assertThat(nominations.fileUrl(hod, slug, uploaded.id())).isEqualTo("/signed/file");
		error(HttpStatus.NOT_FOUND, () -> nominations.fileUrl(voter, slug, uploaded.id()));
		nominations.decide(hod, slug, submission.id(), new Decision(1, "approved", null));
		assertThat(nominations.fileUrl(voter, slug, uploaded.id())).isEqualTo("/signed/file");
		error(HttpStatus.NOT_FOUND, () -> nominations.fileUrl(voter, otherEvent, uploaded.id()));
	}
}
