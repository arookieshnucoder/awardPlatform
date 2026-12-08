package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.award.AwardWorkflowAccess.Roles;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AwardWorkflowAccessIT extends PostgresIntegrationTest {
	@Autowired AwardWorkflowAccess access;
	@Autowired AwardPeople people;
	@Autowired AwardDirectory directory;
	@Autowired ConfiguredNominations nominations;
	@Autowired AwardEvaluations evaluations;
	@Autowired ObjectMapper json;
	UUID ownerA, ownerB, globalAdmin, worker, hod, deputy;
	String eventA, eventB;

	@BeforeEach
	void createIndependentEvents() throws Exception {
		ownerA = profile("owner-a", "manager");
		ownerB = profile("owner-b", "manager");
		grantAwardCreation(ownerA);
		grantAwardCreation(ownerB);
		globalAdmin = profile("platform-admin", "admin");
		worker = profile("employee", "participant");
		hod = profile("head", "participant");
		deputy = profile("deputy", "participant");
		eventA = publish(ownerA);
		eventB = publish(ownerB);
	}

	private UUID profile(String name, String role) {
		return UUID.fromString(insertProfile(name + "@example.test", name, role));
	}

	private String publish(UUID owner) throws Exception {
		String slug = "access-" + UUID.randomUUID();
		var config = json.readValue("""
				{"title":{"en":"Authorisation QA"},"organizer":"Test","timezone":"Asia/Shanghai",
				 "nominationType":"both","poolMode":"separate","tracks":[{"id":"quality","name":{"en":"Quality"},"description":{"en":"Quality improvements"}}],
				 "windows":{"nomination":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				           "approval":{"opensAt":"2020-01-01T00:00:00Z","closesAt":"2100-01-01T00:00:00Z"},
				           "voting":{"opensAt":"2026-12-01T09:00:00+08:00","closesAt":"2026-12-11T23:59:00+08:00"}}}
				""", AwardDefinition.class);
		var draft = directory.create(owner,slug,config);
		directory.publish(owner,slug,draft.version());
		return slug;
	}

	private Roles voter(String email) { return new Roles(email, "Evaluation", null, false, true, false, false, false); }
	private Roles head(String email) { return new Roles(email, "Approval", null, false, false, false, false, true); }
	private Roles nominee(String email, UUID assigned) { return new Roles(email, "Development", assigned, true, false, false, false, false); }
	private Roles none() { return new Roles(null, "Former role", null, false, false, false, false, false); }

	private void deny(HttpStatus expected, Executable action) {
		assertThat(assertThrows(ResponseStatusException.class, action).getStatusCode()).isEqualTo(expected);
	}

	@Test
	void managementFollowsOwnershipOrAnEventGrantAndTheGrantCanBeRevoked() {
		var delegated = new Roles("employee@example.test", "Awards", null, false, false, false, true, false);
		access.saveMember(ownerA,eventA,null,delegated);
		assertThat(access.access(ownerA,eventA)).isEqualTo(new AwardWorkflowAccess.Access(true,true,true,true,true,true,"owner-a"));
		assertThat(access.access(worker,eventA)).isEqualTo(new AwardWorkflowAccess.Access(true,true,true,true,true,true,"employee (Awards)"));
		assertThat(directory.list(worker,"organized")).extracting(AwardDirectory.Event::slug).containsExactly(eventA);
		assertThat(access.saveMember(worker,eventA,null,head("head@example.test")).hod()).isTrue();
		assertThat(access.roster(worker,eventA)).extracting(row -> row.member().profileId()).containsExactlyInAnyOrder(worker,hod);

		for (UUID outsider : new UUID[]{ownerB,globalAdmin}) {
			assertThat(access.access(outsider,eventA).canManage()).isFalse();
			deny(HttpStatus.FORBIDDEN, () -> access.roster(outsider,eventA));
			deny(HttpStatus.FORBIDDEN, () -> access.saveMember(outsider,eventA,hod,none()));
		}
		deny(HttpStatus.FORBIDDEN, () -> access.saveMember(worker,eventB,null,head("head@example.test")));
		access.saveMember(ownerA,eventA,worker,none());
		assertThat(directory.list(worker,"organized")).isEmpty();
		assertThat(access.access(worker,eventA).canManage()).isFalse();
		deny(HttpStatus.FORBIDDEN, () -> access.roster(worker,eventA));
		deny(HttpStatus.FORBIDDEN, () -> access.saveMember(worker,eventA,worker,delegated));
		assertThat(access.roster(ownerA,eventA)).hasSize(2);
	}

	@Test
	void publicDirectoryPagesByStatusAndSearchBeforeReturningContent() throws Exception {
		grantAwardCreation(worker);
		var definition = """
				{"title":{"en":"Directory pagination test","zh":"目录分页测试"},"organizer":"Local directory",
				 "timezone":"Asia/Shanghai","nominationType":"individual","poolMode":"separate",
				 "tracks":[{"id":"delivery","name":{"en":"Delivery","zh":"项目交付"},"description":{"en":"Local delivery"}}],
				 "windows":{"nomination":{"opensAt":"%s","closesAt":"%s"}}}
				""";
		for (int i = 0; i < 14; i++) {
			String start = i == 12 ? "2100-01-01T00:00:00Z" : "2000-01-01T00:00:00Z";
			String end = i == 13 ? "2001-01-01T00:00:00Z" : "2101-01-01T00:00:00Z";
			var draft = directory.create(worker, "page-" + UUID.randomUUID(),
					json.readValue(definition.formatted(start, end), AwardDefinition.class));
			assertThat(draft.canManage()).isTrue();
			directory.publish(worker, draft.slug(), draft.version());
		}
		var first = directory.page(hod, "all", 0, "all", "目录分页测试");
		var second = directory.page(hod, "all", 1, "all", "项目交付");
		assertThat(first.total()).isEqualTo(14);
		assertThat(first.content()).hasSize(12).allMatch(event -> !event.canManage());
		assertThat(second.content()).hasSize(2).doesNotContainAnyElementsOf(first.content());
		assertThat(directory.page(hod, "all", 0, "open", "Directory pagination test").content()).isEqualTo(first.content());
		assertThat(directory.page(hod, "all", 0, "upcoming", "Directory pagination test").content()).hasSize(1);
		assertThat(directory.page(hod, "organized", 0, "all", "Directory pagination test").content()).isEmpty();
	}

	@Test
	void peopleDirectoryFiltersAndPagesBeyondTheFirstTwoHundredProfiles() {
		jdbc.update("""
				INSERT INTO profiles(email,name,password_hash,org_code)
				SELECT 'page-' || n || '@example.test', 'Page user ' || lpad(n::text,3,'0'), '-', 'Paging'
				FROM generate_series(1,215) n
				""");
		var page = people.page(ownerA,eventA,20,"page user","Paging","");
		assertThat(page.total()).isEqualTo(215);
		assertThat(page.content()).hasSize(10);
		assertThat(page.content().getFirst().name()).isEqualTo("Page user 201");
		var selected = people.page(ownerA,eventA,0,"Page user 215","","unassigned").content().getFirst();
		access.savePerson(ownerA,eventA,selected.profileId(),new Roles(null,null,null,false,true,true,false,false));
		assertThat(people.page(ownerA,eventA,0,"Page user 215","Paging","scorer").total()).isEqualTo(1);
		assertThat(people.page(ownerB,eventB,0,"Page user 215","Paging","scorer").total()).isZero();
		deny(HttpStatus.FORBIDDEN, () -> people.page(worker,eventA,0,"","",""));
	}

	@Test
	void identicalAccountEmailCanHoldIndependentRolesInDifferentEvents() {
		access.saveMember(ownerA,eventA,null,voter("EMPLOYEE@example.test"));
		access.saveMember(ownerB,eventB,null,new Roles("employee@example.test","Committee",null,false,false,true,false,false));
		assertThat(access.access(worker,eventA)).isEqualTo(new AwardWorkflowAccess.Access(false,false,true,false,false,false,null));
		assertThat(access.access(worker,eventB)).isEqualTo(new AwardWorkflowAccess.Access(false,false,false,true,false,false,null));
		assertThat(access.roster(ownerA,eventA).getFirst().member().department()).isEqualTo("Evaluation");
		assertThat(access.roster(ownerB,eventB).getFirst().member().department()).isEqualTo("Committee");
		assertThat(evaluations.candidates(worker,eventA,true)).isEmpty();
		deny(HttpStatus.FORBIDDEN, () -> evaluations.candidates(worker,eventB,true));
		deny(HttpStatus.FORBIDDEN, () -> evaluations.evaluations(worker,eventA));
		deny(HttpStatus.CONFLICT, () -> evaluations.evaluations(worker,eventB));
		deny(HttpStatus.CONFLICT, () -> access.saveMember(ownerA,eventA,null,voter("employee@example.test")));
		access.saveMember(ownerA,eventA,worker,none());
		deny(HttpStatus.FORBIDDEN, () -> evaluations.candidates(worker,eventA,true));
		assertThat(access.access(worker,eventB).canScore()).isTrue();
	}

	@Test
	void nominationsRequireADifferentEligibleHeadInThisEvent() {
		access.saveMember(ownerB,eventB,null,head("head@example.test"));
		deny(HttpStatus.BAD_REQUEST, () -> access.saveMember(ownerA,eventA,null,nominee("employee@example.test",null)));
		deny(HttpStatus.BAD_REQUEST, () -> access.saveMember(ownerA,eventA,null,nominee("employee@example.test",hod)));
		access.saveMember(ownerA,eventA,null,voter("head@example.test"));
		deny(HttpStatus.BAD_REQUEST, () -> access.saveMember(ownerA,eventA,null,nominee("employee@example.test",hod)));
		access.saveMember(ownerA,eventA,hod,head(null));
		deny(HttpStatus.BAD_REQUEST, () -> access.saveMember(ownerA,eventA,hod,nominee(null,hod)));
		assertThat(access.saveMember(ownerA,eventA,null,nominee("employee@example.test",hod)).hodId()).isEqualTo(hod);
		assertThat(access.access(worker,eventA).canNominate()).isTrue();
		assertThat(access.access(worker,eventB).canNominate()).isFalse();
	}

	@Test
	void headRoleMustRemainUntilAssignedStaffAndFrozenPendingDecisionsAreCleared() {
		access.saveMember(ownerA,eventA,null,head("head@example.test"));
		access.saveMember(ownerA,eventA,null,head("deputy@example.test"));
		access.saveMember(ownerA,eventA,null,nominee("employee@example.test",hod));
		deny(HttpStatus.CONFLICT, () -> access.saveMember(ownerA,eventA,hod,none()));
		var n = nominations.submit(worker,eventA,new ConfiguredNominations.Submission("individual","quality","Quality",
				json.createObjectNode(), null));
		access.saveMember(ownerA,eventA,worker,nominee(null,deputy));
		deny(HttpStatus.CONFLICT, () -> access.saveMember(ownerA,eventA,hod,none()));
		assertThat(nominations.approvals(hod,eventA)).extracting(ConfiguredNominations.Nomination::id).containsExactly(n.id());
		assertThat(nominations.approvals(deputy,eventA)).isEmpty();
		nominations.decide(hod,eventA,n.id(),new ConfiguredNominations.Decision(1,"approved",null));
		access.saveMember(ownerA,eventA,hod,none());
		assertThat(access.access(hod,eventA).canApprove()).isFalse();
		deny(HttpStatus.FORBIDDEN, () -> nominations.approvals(hod,eventA));
	}

	@Test
	void configuredWindowIncludesItsOpeningInstantAndExcludesItsClosingInstant() {
		var event = access.event(worker,eventA);
		var opens = Instant.parse("2026-12-01T01:00:00Z");
		var closes = Instant.parse("2026-12-11T15:59:00Z");
		assertThat(assertThrows(AwardWorkflowAccess.StageUnavailable.class, () -> at(opens.minusNanos(1)).requireOpen(event,"voting")).getReason())
				.isEqualTo("Voting is coming soon.");
		assertDoesNotThrow(() -> at(opens).requireOpen(event,"voting"));
		assertDoesNotThrow(() -> at(closes.minusNanos(1)).requireOpen(event,"voting"));
		var closed = assertThrows(AwardWorkflowAccess.StageUnavailable.class, () -> at(closes).requireOpen(event,"voting"));
		assertThat(closed.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(closed.getReason()).isEqualTo("Voting Section is closed at 11 Dec 2026, 23:59 (Asia/Shanghai).");
		var response = new wtf.hackhub.presentation.common.GlobalExceptionHandler().handleAwardStage(closed);
		assertThat(response.getTitle()).isEqualTo("Award stage unavailable");
		assertThat(response.getDetail()).isEqualTo(closed.getReason());
		deny(HttpStatus.CONFLICT, () -> at(opens).requireOpen(event,"scoring"));
		assertDoesNotThrow(() -> at(closes).requireOpen(access.event(ownerA,eventA),"voting"));
		assertDoesNotThrow(() -> at(opens).requireOpen(access.event(ownerA,eventA),"scoring"));
		deny(HttpStatus.CONFLICT, () -> at(closes).requireOpen(access.event(ownerA,eventB),"voting"));
	}

	private AwardWorkflowAccess at(Instant time) {
		return new AwardWorkflowAccess(jdbc,directory, Clock.fixed(time, ZoneOffset.UTC));
	}
}
