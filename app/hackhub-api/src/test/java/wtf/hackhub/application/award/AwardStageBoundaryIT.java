package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.time.Clock;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static wtf.hackhub.support.MockAuthHelper.asParticipant;

@AutoConfigureMockMvc
class AwardStageBoundaryIT extends PostgresIntegrationTest {

	private static final Instant START = Instant.parse("2026-12-07T01:00:00Z");
	private static final Instant END = START.plusSeconds(1);
	private static final String BASE = "/api/v1/award-events/stage-boundary";
	private static final String SUBMISSION = """
			{"nominationType":"individual","trackId":"impact","title":"Boundary test","answers":{"summary":"Two words"}}
			""";

	private enum Boundary {
		BEFORE(START.minusNanos(1), false), START_EXACT(START, true),
		BEFORE_END(END.minusNanos(1), true), END_EXACT(END, false), AFTER(END.plusNanos(1), false),
		UNCONFIGURED(START, false);
		final Instant now;
		final boolean open;
		Boundary(Instant now, boolean open) { this.now = now; this.open = open; }
	}

	@Autowired MockMvc mvc;
	@Autowired ObjectMapper json;
	@Autowired AwardDirectory directory;
	@MockBean Clock clock;

	private UUID person(String name) {
		return UUID.fromString(insertProfile(name + "@example.test", name, "participant"));
	}

	private UUID nomination(UUID event, UUID author, UUID head, String status) {
		var id = UUID.randomUUID();
		jdbc.update("""
				INSERT INTO award_nominations(event_id,id,config_version,submitter_id,submitter_name,department,
				    hod_id,nomination_type,track_id,title,answers,member_names,file_names,status,revision)
				VALUES (?,?,1,?,'Fixture','QA',?,'team','impact','Boundary fixture','{}','{}','{}',?,1)
				""", event, id, author, head, status);
		return id;
	}

	private MockHttpServletRequestBuilder payload(MockHttpServletRequestBuilder request, String value) {
		return request.contentType(MediaType.APPLICATION_JSON).content(value);
	}

	private void expected(MockHttpServletRequestBuilder request, UUID user, boolean open, int success) throws Exception {
		var result = mvc.perform(request.with(asParticipant(user))).andExpect(status().is(open ? success : 409));
		if (!open) result.andExpect(jsonPath("$.title").value("Award stage unavailable"));
	}

	@ParameterizedTest
	@EnumSource(Boundary.class)
	void enforcesEachStageAtTheHttpBoundary(Boundary boundary) throws Exception {
		when(clock.instant()).thenReturn(boundary.now);
		var owner = person("owner");
		grantAwardCreation(owner);
		var author = person("author");
		var head = person("head");
		var control = person("ordinary");
		var definition = (ObjectNode) json.readTree("""
				{"title":{"en":"Stage test"},"organizer":"QA","timezone":"Asia/Shanghai","nominationType":"both",
				 "poolMode":"separate","tracks":[{"id":"impact","name":{"en":"Impact"},"description":{"en":"Impact"}}],
				 "voting":{"votesPerPool":1,"allowWithdrawal":true},"criteria":[{"label":"Impact","weight":100}],
				 "forms":{"individual":[{"key":"summary","label":"Summary","type":"richText","required":true,"maxWords":2}]}}
				""");
		var windows = definition.putObject("windows");
		for (String stage : new String[]{"nomination", "resubmission", "approval", "voting", "scoring"}) {
			if (boundary != Boundary.UNCONFIGURED || stage.equals("nomination")) {
				windows.putObject(stage).put("opensAt", "2026-12-07T09:00:00+08:00").put("closesAt", "2026-12-07T09:00:01+08:00");
			}
		}
		var draft = directory.create(owner, "stage-boundary", json.treeToValue(definition, AwardDefinition.class));
		var edition = directory.publish(owner, draft.slug(), draft.version()).id();
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,is_hod) VALUES(?,?,true)", edition, head);
		jdbc.update("INSERT INTO award_event_members(event_id,profile_id,hod_id,can_nominate,can_vote) VALUES(?,?,?,true,true)", edition, author, head);
		var approved = nomination(edition, null, head, "approved");
		var pending = nomination(edition, null, head, "pending");
		var returned = nomination(edition, author, head, "rejected");
		if (boundary == Boundary.START_EXACT) {
			var invalid = (ObjectNode) json.readTree(SUBMISSION);
			for (String title : new String[]{"", "\u00a0\u200b", "x".repeat(201)}) {
				invalid.put("title", title);
				mvc.perform(payload(post(BASE + "/nominations"), invalid.toString()).with(asParticipant(author)))
						.andExpect(status().isBadRequest());
			}
			invalid.put("title", "x".repeat(200));
			for (String answer : new String[]{"", "\u00a0\u200b", "one\u00a0two\u202fthree"}) {
				((ObjectNode) invalid.get("answers")).put("summary", answer);
				mvc.perform(payload(post(BASE + "/nominations"), invalid.toString()).with(asParticipant(author)))
						.andExpect(status().isBadRequest());
			}
			for (String scores : new String[]{"[0]", "[11]", "[]", "[8,9]"}) {
				mvc.perform(payload(put(BASE + "/evaluations/{id}", approved), "{\"scores\":" + scores + "}").with(asParticipant(head)))
						.andExpect(status().isBadRequest());
			}
			invalid.put("trackId", "another-event-track");
			((ObjectNode) invalid.get("answers")).put("summary", "Two words");
			mvc.perform(payload(post(BASE + "/nominations"), invalid.toString()).with(asParticipant(author)))
					.andExpect(status().isBadRequest());
		}

		String submission = boundary == Boundary.START_EXACT ? SUBMISSION.replace("Boundary test", "x".repeat(200)) : SUBMISSION;
		expected(payload(post(BASE + "/nominations"), submission), author, boundary.open || boundary == Boundary.UNCONFIGURED, 201);
		expected(payload(put(BASE + "/nominations/{id}/resubmit", returned), """
				{"nominationType":"team","trackId":"impact","title":"Updated","answers":{},"revision":1}
				"""), author, boundary.open, 200);
		expected(get(BASE + "/approvals"), head, boundary.open, 200);
		expected(payload(post(BASE + "/nominations/{id}/decision", pending), "{\"revision\":1,\"decision\":\"approved\"}"), head, boundary.open, 200);
		expected(get(BASE + "/candidates"), author, boundary.open, 200);
		expected(put(BASE + "/votes/{id}", approved), author, boundary.open, 204);
		expected(delete(BASE + "/votes/{id}", approved), author, boundary.open, 204);
		expected(get(BASE + "/evaluations"), head, boundary.open, 200);
		expected(payload(put(BASE + "/evaluations/{id}", approved), "{\"scores\":[10]}"), head, boundary.open, 204);
		mvc.perform(get(BASE + "/evaluations").with(asParticipant(control))).andExpect(status().isForbidden());
		mvc.perform(get(BASE + "/results").with(asParticipant(head))).andExpect(status().isForbidden());
		assertThat(jdbc.queryForObject("SELECT revision FROM award_nominations WHERE event_id=? AND id=?", Integer.class, edition, returned))
				.isEqualTo(boundary.open ? 2 : 1);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_evaluations WHERE event_id=?", Integer.class, edition))
				.isEqualTo(boundary.open ? 1 : 0);
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_votes WHERE event_id=?", Integer.class, edition)).isZero();
	}
}
