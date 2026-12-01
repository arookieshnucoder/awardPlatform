package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static wtf.hackhub.support.MockAuthHelper.asParticipant;

@AutoConfigureMockMvc
class AwardRegistrationIT extends PostgresIntegrationTest {
	private static final String AWARDS = "/api/v1/award-events";
	@Autowired MockMvc mvc;
	@Autowired ObjectMapper json;

	private UUID participant(String name) {
		return UUID.fromString(insertProfile(name + "@example.test", name, "participant"));
	}

	private ObjectNode definition() throws Exception {
		return (ObjectNode) json.readTree("""
				{"title":{"en":"Registration test"},"organizer":"Test","timezone":"Asia/Shanghai",
				 "nominationType":"both","poolMode":"separate","tracks":[{"id":"impact",
				 "name":{"en":"Impact"},"description":{"en":"","zh":"改善客户体验的成果"}}],
				 "windows":{"nomination":{"opensAt":"2026-01-01T00:00:00Z","closesAt":"2026-12-31T00:00:00Z"}}}
				""");
	}

	private MockHttpServletRequestBuilder create(String slug, ObjectNode definition) {
		var payload = json.createObjectNode().put("slug", slug).set("definition", definition);
		return post(AWARDS).contentType(MediaType.APPLICATION_JSON).content(payload.toString());
	}

	private MockHttpServletRequestBuilder save(String slug, int version, ObjectNode definition) {
		var payload = json.createObjectNode().put("version", version).set("definition", definition);
		return put(AWARDS + "/" + slug + "/config/draft").contentType(MediaType.APPLICATION_JSON).content(payload.toString());
	}

	private ObjectNode track(ObjectNode config) {
		return (ObjectNode) config.get("tracks").get(0);
	}

	@Test
	void authenticatedParticipantsCanCreateAndManageOnlyTheirOwnAward() throws Exception {
		var creator = participant("creator");
		var other = participant("other");
		var definition = definition();
		mvc.perform(create("first", definition).with(asParticipant(creator)))
				.andExpect(status().isCreated()).andExpect(jsonPath("$.canManage").value(true))
				.andExpect(jsonPath("$.definition.tracks[0].description.zh").value("改善客户体验的成果"));
		assertThat(jdbc.queryForObject("SELECT owner_profile_id FROM award_events WHERE slug='first'", UUID.class)).isEqualTo(creator);
		mvc.perform(create("second", definition).with(asParticipant(other))).andExpect(status().isCreated());
		mvc.perform(get(AWARDS).param("view", "organized").with(asParticipant(creator)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].slug").value("first"));
		mvc.perform(save("second", 1, definition).with(asParticipant(creator))).andExpect(status().isNotFound());
		mvc.perform(post(AWARDS + "/second/publish").with(asParticipant(creator)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":1}")).andExpect(status().isNotFound());
		mvc.perform(save("first", 1, definition).with(asParticipant(creator)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
		mvc.perform(post(AWARDS + "/first/publish").with(asParticipant(creator)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk()).andExpect(jsonPath("$.published").value(true));
		mvc.perform(get(AWARDS + "/first").with(asParticipant(other)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.canManage").value(false));
	}

	@Test
	void anonymousAndMissingProfilesCannotCreate() throws Exception {
		mvc.perform(create("anonymous", definition())).andExpect(status().isUnauthorized());
		mvc.perform(create("orphan", definition()).with(asParticipant(UUID.randomUUID()))).andExpect(status().isForbidden());
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_events WHERE slug IN ('anonymous','orphan')", Integer.class))
				.isZero();
	}

	@Test
	void allNewTracksNeedAtLeastOneNonblankDescriptionAndOtherEnglishRequirementsRemain() throws Exception {
		var user = participant("creator");
		var config = definition();
		var second = config.withArray("tracks").addObject().put("id", "quality");
		second.putObject("name").put("en", "Quality");
		mvc.perform(create("sample", config).with(asParticipant(user))).andExpect(status().isBadRequest());
		var description = second.putObject("description").put("en", "  ").put("zh", "　");
		mvc.perform(create("sample", config).with(asParticipant(user))).andExpect(status().isBadRequest());
		description.put("en", "Quality improvements");
		second.putObject("name").put("en", "").put("zh", "质量");
		mvc.perform(create("sample", config).with(asParticipant(user))).andExpect(status().isBadRequest());
		second.putObject("name").put("en", "Quality");
		mvc.perform(create("sample", config).with(asParticipant(user))).andExpect(status().isCreated());
		second.remove("description");
		mvc.perform(save("sample", 1, config).with(asParticipant(user))).andExpect(status().isBadRequest());
	}

	@Test
	void oldDraftMustSaveOneEventRubricBeforePublication() throws Exception {
		var owner = participant("rubric-owner");
		var config = definition();
		config.putObject("criteriaByType").putObject("team").putArray("impact").addObject().put("label", "Impact").put("weight", 100);
		mvc.perform(create("by-track", config).with(asParticipant(owner))).andExpect(status().isBadRequest());
		jdbc.update("""
				WITH draft AS (
				    INSERT INTO award_events(id,slug,entry_type,owner_profile_id,current_version)
				    VALUES (?,'existing-draft','configured',?,1) RETURNING id)
				INSERT INTO award_event_versions(event_id,version,definition) SELECT id,1,?::jsonb FROM draft
				""", UUID.randomUUID(), owner, config.toString());
		mvc.perform(post(AWARDS + "/existing-draft/publish").with(asParticipant(owner)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":1}")).andExpect(status().isBadRequest());
		mvc.perform(save("existing-draft", 1, config).with(asParticipant(owner))).andExpect(status().isBadRequest());
		config.remove("criteriaByType");
		config.putArray("criteria").addObject().put("label", "Contribution").put("weight", 100);
		mvc.perform(save("existing-draft", 1, config).with(asParticipant(owner))).andExpect(status().isOk());
		mvc.perform(post(AWARDS + "/existing-draft/publish").with(asParticipant(owner)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk()).andExpect(jsonPath("$.definition.criteria[0].label").value("Contribution"));
	}

	@Test
	void aLegacyTrackCanRemainUndescribedOnEditAndPublishButANewTrackCannot() throws Exception {
		var owner = participant("legacy-owner");
		var event = UUID.randomUUID();
		var config = definition();
		track(config).remove("description");
		jdbc.update("""
				WITH draft AS (
				    INSERT INTO award_events(id,slug,entry_type,owner_profile_id,current_version)
				    VALUES (?,'legacy','configured',?,1) RETURNING id, current_version, owner_profile_id)
				INSERT INTO award_event_versions(event_id,version,definition,created_by)
				SELECT id,current_version,?::jsonb,owner_profile_id FROM draft
				""", event, owner, config.toString());
		mvc.perform(get(AWARDS + "/legacy").with(asParticipant(owner))).andExpect(status().isOk());
		var extra = config.withArray("tracks").addObject().put("id", "growth");
		extra.putObject("name").put("en", "Growth");
		mvc.perform(save("legacy", 1, config).with(asParticipant(owner))).andExpect(status().isBadRequest());
		extra.putObject("description").put("en", "Growth achievements");
		mvc.perform(save("legacy", 1, config).with(asParticipant(owner))).andExpect(status().isOk())
				.andExpect(jsonPath("$.version").value(2)).andExpect(jsonPath("$.definition.tracks[0].description").doesNotExist());
		mvc.perform(post(AWARDS + "/legacy/publish").with(asParticipant(owner)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk()).andExpect(jsonPath("$.published").value(true));
	}
}
