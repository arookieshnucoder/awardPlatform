package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static wtf.hackhub.application.award.AwardRosterWorkbookTest.workbook;
import static wtf.hackhub.support.MockAuthHelper.asParticipant;

@AutoConfigureMockMvc
class AwardRosterImportIT extends PostgresIntegrationTest {
	@Autowired AwardDirectory directory;
	@Autowired AwardRosterImport importer;
	@Autowired AwardWorkflowAccess access;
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
		jdbc.update("INSERT INTO sso_identities(tenant_id,object_id,profile_id,verified_email) VALUES (?,?,?,?)",
				UUID.randomUUID(),UUID.randomUUID(),account,email);
	}

	private ConfiguredNominations.Submission entry(String type) {
		return new ConfiguredNominations.Submission(type, "impact", "Example", json.createObjectNode(), null);
	}

	private static final ConfiguredNominations.Decision APPROVE = new ConfiguredNominations.Decision(1, "approved", "");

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
	void historicalWorkbookScoringFlagDoesNotGrantRankingsButExplicitCommitteeRoleDoes() throws Exception {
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
		assertThat(access.access(head,event.slug()).canViewResults()).isTrue();
		assertThat(evaluations.results(head,event.slug())).isEmpty();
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
