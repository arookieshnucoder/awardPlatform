package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static wtf.hackhub.application.award.AwardRosterWorkbookTest.disciplinaryWorkbook;
import static wtf.hackhub.application.award.AwardRosterWorkbookTest.votingWorkbook;
import static wtf.hackhub.application.award.AwardRosterWorkbookTest.workbook;
import static wtf.hackhub.support.MockAuthHelper.asParticipant;

@AutoConfigureMockMvc
class AwardRosterImportIT extends PostgresIntegrationTest {
	@Autowired AwardDirectory directory;
	@Autowired AwardRosterImport importer;
	@Autowired AwardWorkflowAccess access;
	@Autowired AwardPeople people;
	@Autowired ConfiguredNominations nominations;
	@Autowired AwardEvaluations evaluations;
	@Autowired ObjectMapper json;
	@Autowired MockMvc mvc;
	UUID owner;
	AwardDefinition definition;
	MockMultipartFile roster;
	private static final String[] EMPLOYEE = {"Team Member", "D1", "Head Person", "employee@example.test"};
	private static final String[] HEAD = {"Head Person", "D2", "N/A", "head@example.test"};

	@BeforeEach
	void setUp() throws Exception {
		owner = profile("owner");
		grantAwardCreation(owner);
		String open = "{\"opensAt\":\"2020-01-01T00:00:00Z\",\"closesAt\":\"2100-01-01T00:00:00Z\"}";
		definition = json.readValue("""
				{"title":{"en":"Workbook test"},"organizer":"Local","timezone":"Asia/Shanghai","nominationType":"both",
				 "tracks":[{"id":"impact","name":{"en":"Impact"},"description":{"en":"Outcomes"}}],
				 "forms":{"team":[{"key":"members","label":"Members","type":"members","required":false}]},
				 "poolMode":"separate","voting":{"votesPerPool":1,"allowWithdrawal":true},
				 "criteria":[{"label":"Impact","weight":100}],
				 "windows":{"nomination":%s,"approval":%s,"voting":%s,"scoring":%s}}
				""".formatted(open,open,open,open), AwardDefinition.class);
		roster = workbook(EMPLOYEE, HEAD);
	}

	private UUID profile(String name) {
		return UUID.fromString(insertProfile(name+"@example.test",name,"participant"));
	}

	private void verified(UUID account, String email) {
		verified(account, email, null);
	}

	private void verified(UUID account, String email, String nt) {
		jdbc.update("INSERT INTO sso_identities(tenant_id,object_id,profile_id,verified_email,nt) VALUES (?,?,?,?,?)",
				UUID.randomUUID(),UUID.randomUUID(),account,email,nt);
	}

	private ConfiguredNominations.Submission entry(String type) {
		return new ConfiguredNominations.Submission(type, "impact", "Example", json.createObjectNode(), null);
	}

	private static final ConfiguredNominations.Decision APPROVE = new ConfiguredNominations.Decision(1, "approved", "");

	@Test
	void splitsWorkflowGrantsAndUsesNtBeforeEmailForWeightedBallots() throws Exception {
		var employee = profile("employee");
		var manager = profile("manager");
		var primary = profile("primary");
		var fallback = profile("fallback");
		var wrongEmail = profile("wrong-email");
		var delegate = profile("delegate");
		verified(employee, "employee@example.test");
		verified(manager, "manager@example.test", "head01");
		verified(primary, "primary@example.test", "voter01");
		verified(fallback, "fallback@example.test");
		verified(wrongEmail, "wrong-email@example.test");

		var employees = disciplinaryWorkbook(
				new String[]{"00000001", "Employee", "D1", "employee@example.test", "HEAD01", "Manager"});
		var voters = votingWorkbook(
				new String[]{"1-HoD", "Primary", "D2", "wrong-email@example.test", "VOTER01"},
				new String[]{"1-HoD", "Also primary", "D2", "primary@example.test", ""},
				new String[]{"2-LUN Representative", "Also primary", "D2", "primary@example.test", ""},
				new String[]{"1-HoD", "Fallback", "D3", "fallback@example.test", "unmatched"});
		var event = importer.create(owner, "split-permissions", definition.withSeparateVotingRoster(), employees, voters);
		directory.publish(owner, event.slug(), 1);
		var creatorAccess = access.access(owner, event.slug());
		assertThat(creatorAccess.canVote() && creatorAccess.canScore() && creatorAccess.canManage()).isTrue();
		access.savePerson(owner, event.slug(), delegate,
				new AwardWorkflowAccess.Roles(null, "", null, false, false, false, true, false));
		var delegatedAccess = access.access(delegate, event.slug());
		assertThat(delegatedAccess.canManage()).isTrue();
		assertThat(delegatedAccess.canVote() || delegatedAccess.canScore()).isFalse();
		assertThat(people.page(owner, event.slug(), 0, "owner@example.test", "", "voter").total()).isEqualTo(1);
		assertThat(people.page(owner, event.slug(), 0, "owner@example.test", "", "scorer").total()).isEqualTo(1);
		assertThat(access.access(employee, event.slug()).canVote()).isFalse();
		assertThat(access.access(manager, event.slug()).canScore()).isFalse();
		assertThat(access.access(wrongEmail, event.slug()).canVote()).isFalse();
		assertThat(access.access(primary, event.slug()).canScore()).isTrue();
		assertThat(access.access(fallback, event.slug()).canVote()).isTrue();

		var nomination = nominations.submit(employee, event.slug(), entry("team"));
		nominations.decide(manager, event.slug(), nomination.id(), APPROVE);
		evaluations.vote(primary, event.slug(), nomination.id(), true);
		evaluations.vote(primary, event.slug(), nomination.id(), true);
		assertThat(evaluations.results(owner, event.slug()).getFirst().voteCount()).isEqualTo(2);
		evaluations.vote(fallback, event.slug(), nomination.id(), true);
		assertThat(evaluations.results(owner, event.slug()).getFirst().voteCount()).isEqualTo(3);

		assertThatThrownBy(() -> evaluations.exportVotes(primary, event.slug()))
				.isInstanceOfSatisfying(ResponseStatusException.class, error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
		try (var report = WorkbookFactory.create(new ByteArrayInputStream(evaluations.exportVotes(owner, event.slug())))) {
			assertThat(report.getNumberOfSheets()).isEqualTo(2);
			var teams = report.getSheet("Team");
			assertThat(teams.getLastRowNum()).isEqualTo(2);
			assertThat(teams.getRow(2).getCell(0).getStringCellValue()).isEqualTo(nomination.title());
			assertThat(teams.getRow(2).getCell(1).getStringCellValue()).isEqualTo("Impact");
			assertThat(teams.getRow(2).getCell(2).getStringCellValue()).isEqualTo("primary");
			assertThat(teams.getRow(2).getCell(3).getNumericCellValue()).isEqualTo(2);
			assertThat(report.getSheet("Individual").getLastRowNum()).isZero();
		}
		evaluations.vote(primary, event.slug(), nomination.id(), false);
		evaluations.vote(primary, event.slug(), nomination.id(), false);
		assertThat(evaluations.results(owner, event.slug()).getFirst().voteCount()).isEqualTo(1);
		evaluations.vote(owner, event.slug(), nomination.id(), true);
		evaluations.score(owner, event.slug(), nomination.id(), List.of(8), "");
		var result = evaluations.results(owner, event.slug()).getFirst();
		assertThat(result.voteCount()).isEqualTo(2);
		assertThat(result.scoreCount()).isEqualTo(1);

		access.savePerson(delegate, event.slug(), wrongEmail,
				new AwardWorkflowAccess.Roles(null, "", null, false, true, false, false, false));
		var added = access.access(wrongEmail, event.slug());
		assertThat(added.canVote()).isTrue();
		assertThat(added.canScore()).isFalse();
		assertThat(people.page(owner, event.slug(), 0, "wrong-email@example.test", "", "voter").total()).isEqualTo(1);
		evaluations.vote(wrongEmail, event.slug(), nomination.id(), true);
		assertThat(evaluations.results(owner, event.slug()).getFirst().voteCount()).isEqualTo(3);

		access.savePerson(delegate, event.slug(), wrongEmail,
				new AwardWorkflowAccess.Roles(null, "", null, false, false, true, false, false));
		assertThat(access.access(wrongEmail, event.slug()).canVote()).isFalse();
		assertThat(access.access(wrongEmail, event.slug()).canScore()).isTrue();
		evaluations.score(wrongEmail, event.slug(), nomination.id(), List.of(7), "");
		assertThat(evaluations.results(owner, event.slug()).getFirst().scoreCount()).isEqualTo(2);
	}

	@Test
	void disciplinaryWorkbookUnitesEmployeeAndNtRolesAndKeepsAssignmentsBeforeManagerLogin() throws Exception {
		var xlsx = disciplinaryWorkbook(
				new String[]{"00000001", "Employee", "D1", "employee@example.test", "LEAD01", "Manager Employee"},
				new String[]{"00000002", "Manager Employee", "D2", "lead@example.test", "NEXT02", "External Manager"},
				new String[]{"00000003", "Missing Email", "D1", "", "LEAD01", "Manager Employee"});
		var event = importer.create(owner, "disciplinary", definition, xlsx);
		UUID managerKey = jdbc.queryForObject("SELECT member_key FROM award_event_members WHERE event_id=? AND nt='lead01'", UUID.class, event.id());
		importer.save(owner, event.slug(), 1, definition, xlsx);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_event_members WHERE event_id=?", Integer.class, event.id())).isEqualTo(5);
		directory.publish(owner, event.slug(), 2);

		var employee = profile("employee");
		verified(employee, "EMPLOYEE@example.test", "employee01");
		var submitted = nominations.submit(employee, event.slug(), entry("team"));
		assertThat(submitted.hodId()).isEqualTo(managerKey);

		var manager = profile("lead");
		verified(manager, "lead@example.test", "lead01");
		var grants = access.access(manager, event.slug());
		assertThat(grants.canNominate() && grants.canVote() && grants.canApprove() && grants.canScore()).isTrue();
		assertThat(grants.canViewResults()).isFalse();
		assertThat(nominations.approvals(manager, event.slug())).extracting("id").containsExactly(submitted.id());
		assertThat(nominations.decide(manager, event.slug(), submitted.id(), APPROVE).status()).isEqualTo("approved");
		var managersOwn = nominations.submit(manager, event.slug(), entry("individual"));

		var external = profile("external");
		verified(external, "external@example.test", "next02");
		var externalGrants = access.access(external, event.slug());
		assertThat(externalGrants.canApprove() && externalGrants.canScore()).isTrue();
		assertThat(externalGrants.canNominate() || externalGrants.canVote()).isFalse();
		assertThat(nominations.approvals(external, event.slug())).extracting("id").containsExactly(managersOwn.id());
		assertThat(people.page(owner, event.slug(), 0, "external@example.test", "", "hod").content())
				.singleElement().satisfies(p -> assertThat(p.workbook().hod()).isTrue());
		var impostor = profile("duplicate-nt");
		verified(impostor, "duplicate-nt@example.test", "lead01");
		assertThat(access.access(impostor, event.slug()).canApprove()).isFalse();
		assertThat(access.access(manager, event.slug()).canApprove()).isFalse();
		assertThat(access.access(manager, event.slug()).canNominate()).isTrue();
	}

	@Test
	void importsTheSuppliedRbcnWorkbookAndRunsTheAssignedWorkflowWhenAvailable() throws Exception {
		String sample = System.getProperty("award.test.rbcnWorkbook");
		assumeTrue(sample != null, "The internal roster is supplied only for local acceptance tests.");
		MockMultipartFile file;
		try (var input = Files.newInputStream(Path.of(sample))) {
			file = new MockMultipartFile("roster", input);
		}
		var roster = AwardRosterWorkbook.read(file);
		var employee = roster.stream().filter(p -> p.employee() && p.email() != null).findFirst().orElseThrow();
		var assignedHead = roster.stream().filter(p -> p.hod() && p.key().equals(employee.head())).findFirst().orElseThrow();
		var otherHead = roster.stream().filter(p -> p.hod() && !p.key().equals(employee.head())).findFirst().orElseThrow();
		var event = importer.create(owner, "rbcn-sample", definition, file);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_event_members WHERE event_id=?", Integer.class, event.id())).isEqualTo(3261);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_event_members WHERE event_id=? AND nt IS NOT NULL", Integer.class, event.id())).isEqualTo(356);
		directory.publish(owner, event.slug(), 1);
		var staff = profile("sample-employee");
		verified(staff, employee.email());
		var submitted = nominations.submit(staff, event.slug(), entry("team"));
		var manager = profile("sample-manager");
		verified(manager, "sample-manager@example.test", assignedHead.nt());
		var unrelatedManager = profile("other-manager");
		verified(unrelatedManager, "other-manager@example.test", otherHead.nt());
		assertThat(nominations.approvals(unrelatedManager, event.slug())).isEmpty();
		assertThat(nominations.approvals(manager, event.slug())).extracting("id").containsExactly(submitted.id());
		assertThat(nominations.decide(manager, event.slug(), submitted.id(), APPROVE).status()).isEqualTo("approved");
		evaluations.score(manager, event.slug(), submitted.id(), List.of(8), "");
		assertThat(evaluations.evaluations(manager, event.slug())).extracting("scores").containsExactly(List.of(8));
		evaluations.vote(staff, event.slug(), submitted.id(), true);
		assertThat(evaluations.candidates(staff, event.slug(), true)).extracting("id").containsExactly(submitted.id());
		evaluations.vote(staff, event.slug(), submitted.id(), false);
		assertThat(evaluations.candidates(staff, event.slug(), true)).isEmpty();
	}

	@Test
	void importedEmployeeSubmitsBeforeHodFirstLoginThenHodApprovesAndScores() throws Exception {
		var event = importer.create(owner,"workbook",definition,roster);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM profiles",Integer.class)).isEqualTo(1);
		directory.publish(owner,event.slug(),1);
		var other = directory.create(owner,"other",definition);
		directory.publish(owner,other.slug(),1);
		var employee = profile("employee");
		assertThat(access.access(employee,event.slug()).canNominate()).isFalse();
		verified(employee,"EMPLOYEE@example.test");
		assertThat(access.access(employee,other.slug()).canVote()).isFalse();
		var submitted = nominations.submit(employee,event.slug(),entry("individual"));
		var head = profile("head");
		assertThat(submitted.hodId()).isNotEqualTo(head);
		assertThatThrownBy(() -> nominations.approvals(head,event.slug())).isInstanceOf(ResponseStatusException.class);
		verified(head,"head@example.test");
		var outsider = profile("unrelated");
		access.saveMember(owner,event.slug(),null,new AwardWorkflowAccess.Roles("unrelated@example.test","D2",null,false,false,false,false,true));
		assertThat(nominations.approvals(outsider,event.slug())).isEmpty();
		assertThatThrownBy(() -> nominations.decide(outsider,event.slug(),submitted.id(),APPROVE))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
		assertThat(nominations.approvals(head,event.slug())).extracting("id").containsExactly(submitted.id());
		assertThat(nominations.decide(head,event.slug(),submitted.id(),APPROVE).status()).isEqualTo("approved");
		evaluations.vote(employee,event.slug(),submitted.id(),true);
		evaluations.score(head,event.slug(),submitted.id(),List.of(8),"");
		assertThat(evaluations.candidates(employee,event.slug(),true)).extracting("id").containsExactly(submitted.id());
		assertThat(evaluations.evaluations(head,event.slug()).getFirst().scores()).containsExactly(8);
		assertThat(access.access(head,event.slug()).canViewResults()).isFalse();
		assertThatThrownBy(() -> evaluations.results(head,event.slug()))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
		assertThatThrownBy(() -> evaluations.resultDetails(head,event.slug(),submitted.id()))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
		var self = nominations.submit(head,event.slug(),entry("individual"));
		assertThat(nominations.decide(head,event.slug(),self.id(),APPROVE).status()).isEqualTo("approved");
		verified(outsider,"head@example.test");
		assertThat(access.member(event.id(),head)).isNull();
		assertThat(nominations.approvals(outsider,event.slug())).isEmpty();
	}

	@Test
	void neitherHistoricalWorkbookScoringFlagNorCommitteeRoleGrantsRankings() throws Exception {
		var event = importer.create(owner,"ranking-permissions",definition,roster);
		directory.publish(owner,event.slug(),1);
		var head = profile("head");
		verified(head,"head@example.test");
		jdbc.update("UPDATE award_event_members SET can_score=true WHERE event_id=? AND roster_email=?", event.id(), "head@example.test");
		var old = access.access(head,event.slug());
		assertThat(old.canApprove() && old.canScore()).isTrue();
		assertThat(old.canViewResults()).isFalse();
		assertThatThrownBy(() -> evaluations.results(head,event.slug()))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
		access.saveMember(owner,event.slug(),null,new AwardWorkflowAccess.Roles("head@example.test","D2",null,false,false,true,false,false));
		var committee = access.access(head,event.slug());
		assertThat(committee.canScore()).isTrue();
		assertThat(committee.canViewResults()).isFalse();
		assertThatThrownBy(() -> evaluations.results(head,event.slug()))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
		assertThat(evaluations.results(owner,event.slug())).isEmpty();
	}

	@Test
	void referencedOnlyHeadCanReceiveAManualRoleWhileMultipleAddressesFailClosed() throws Exception {
		var external = workbook(new String[]{"Employee","Employees","head@example.test","employee@example.test"});
		var event = importer.create(owner,"external",definition,external);
		var head = profile("head");
		verified(head,"head@example.test");
		var imported = access.member(event.id(),head);
		assertThat(imported.hod()).isTrue();
		assertThat(imported.nominee()).isFalse();
		assertThat(imported.voter()).isFalse();
		access.saveMember(owner,event.slug(),null,new AwardWorkflowAccess.Roles("head@example.test","ManualUnit",null,false,true,false,false,false));
		var merged = access.member(event.id(),head);
		assertThat(merged.department()).isEqualTo("ManualUnit");
		assertThat(merged.hod() && merged.voter()).isTrue();
		assertThatThrownBy(() -> access.saveMember(owner,event.slug(),head,new AwardWorkflowAccess.Roles(
				null,"ManualUnit",imported.profileId(),true,true,false,false,false))).isInstanceOf(ResponseStatusException.class);
		verified(head,"other@example.test");
		var unbound = access.member(event.id(),head);
		assertThat(unbound.hod()).isFalse();
		assertThat(unbound.voter()).isTrue();
		assertThat(unbound.profileId()).isEqualTo(head);
	}

	@Test
	void reimportPreservesManualGrantsStableHodsAndRollsBackIfRemovingAManualEmployeesHod() throws Exception {
		var event = importer.create(owner,"replace",definition,roster);
		var head = profile("local-head");
		verified(head,"head@example.test");
		var headKey = access.member(event.id(),head).profileId();
		access.saveMember(owner,event.slug(),null,new AwardWorkflowAccess.Roles("local-head@example.test","D2",null,false,false,false,true,false));
		var manual = profile("manual");
		access.saveMember(owner,event.slug(),null,new AwardWorkflowAccess.Roles("manual@example.test","D3",headKey,true,true,false,false,false));
		var updated = importer.save(owner,event.slug(),1,definition,roster);
		assertThat(updated.version()).isEqualTo(2);
		assertThat(access.member(event.id(),head).profileId()).isEqualTo(headKey);
		assertThat(access.member(event.id(),head).eventAdmin()).isTrue();
		assertThat(access.member(event.id(),manual).hodId()).isEqualTo(headKey);
		var demoted = workbook(new String[]{"Head Person","D2","external@example.test","head@example.test"});
		assertThatThrownBy(() -> importer.save(owner,event.slug(),2,definition,demoted))
				.isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
		assertThat(directory.get(owner,event.slug()).version()).isEqualTo(2);
		assertThat(access.member(event.id(),head).hod()).isTrue();
		directory.publish(owner,event.slug(),2);
		assertThat(access.members(manual,event.slug(),"Head")).extracting("profileId").containsExactly(headKey);
		var answers = json.createObjectNode();
		answers.putArray("members").add(headKey.toString()).add(head.toString());
		assertThatThrownBy(() -> nominations.submit(manual,event.slug(),
				new ConfiguredNominations.Submission("team","impact","Team",answers,null))).hasMessageContaining("once");
		assertThat(nominations.approvals(head,event.slug())).isEmpty();
		assertThat(nominations.submit(manual,event.slug(),entry("team")).hodId()).isEqualTo(headKey);
	}

	@Test
	void multipartValidatesWorkbookAndRollsBackTheEntireDraft() throws Exception {
		var body = json.createObjectNode().put("slug","multipart");
		body.set("definition",json.valueToTree(definition));
		var request = new MockMultipartFile("request","","application/json",json.writeValueAsBytes(body));
		var invalid = workbook(new String[]{"Someone","D","Unknown","some@example.test"});
		mvc.perform(multipart("/api/v1/award-events").file(request).file(invalid).with(asParticipant(owner)))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("Row 2")));
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_events WHERE slug='multipart'",Long.class)).isZero();
		mvc.perform(multipart("/api/v1/award-events").file(request).file(roster).with(asParticipant(owner)))
				.andExpect(status().isCreated()).andExpect(jsonPath("$.version").value(1));
	}
}
