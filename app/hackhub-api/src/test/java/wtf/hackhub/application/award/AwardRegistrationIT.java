package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import wtf.hackhub.support.PostgresIntegrationTest;

import java.nio.charset.StandardCharsets;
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

	private UUID creator(String name) {
		var user = participant(name);
		grantAwardCreation(user);
		return user;
	}

	private ObjectNode definition() throws Exception {
		return (ObjectNode) json.readTree("""
				{"title":{"en":"Registration test"},"organizer":"Test","timezone":"Asia/Shanghai","separateVotingRoster":true,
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
	void listedParticipantsCanCreateAndManageOnlyTheirOwnAward() throws Exception {
		var creator = creator("creator");
		var other = creator("other");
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
	void voteTotalVisibilityIsEditableForNewDraftsOnly() throws Exception {
		var user = creator("vote-visibility-creator");
		var legacy = definition();
		var hidden = definition().put("showVoteTotals", false);
		var visible = definition().put("showVoteTotals", true);
		mvc.perform(create("existing-draft", legacy).with(asParticipant(user))).andExpect(status().isCreated());
		mvc.perform(save("existing-draft", 1, visible).with(asParticipant(user))).andExpect(status().isBadRequest());
		mvc.perform(save("existing-draft", 1, legacy).with(asParticipant(user)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.definition.showVoteTotals").doesNotExist());
		mvc.perform(create("new-draft", hidden).with(asParticipant(user)))
				.andExpect(status().isCreated()).andExpect(jsonPath("$.definition.showVoteTotals").value(false));
		mvc.perform(save("new-draft", 1, visible).with(asParticipant(user)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.definition.showVoteTotals").value(true));
		mvc.perform(post(AWARDS + "/new-draft/publish").with(asParticipant(user)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk());
		mvc.perform(save("new-draft", 2, hidden).with(asParticipant(user))).andExpect(status().isConflict());
	}

	@Test
	void softDeletesOnlyTheManagedDraftAtTheCurrentVersionAndRetainsItsConfiguration() throws Exception {
		var owner = creator("draft-owner");
		var other = participant("another-organizer");
		var config = definition();
		config.putObject("forms").putArray("team").addObject().put("key", "background").put("label", "Background & Goals")
				.put("type", "richText").put("required", true).put("maxWords", 300)
				.put("help", "Describe the project background.").put("helpZh", "请描述项目背景。");
		mvc.perform(create("to-delete", config).with(asParticipant(owner))).andExpect(status().isCreated());
		mvc.perform(save("to-delete", 1, config).with(asParticipant(owner))).andExpect(status().isOk());
		mvc.perform(get(AWARDS + "/to-delete").with(asParticipant(owner)))
				.andExpect(jsonPath("$.definition.forms.team[0].help").value("Describe the project background."))
				.andExpect(jsonPath("$.definition.forms.team[0].helpZh").value("请描述项目背景。"));
		String remove = AWARDS + "/to-delete/config/draft";
		mvc.perform(delete(remove).param("version", "2")).andExpect(status().isUnauthorized());
		mvc.perform(delete(remove).param("version", "2").with(asParticipant(other))).andExpect(status().isNotFound());
		mvc.perform(delete(remove).param("version", "1").with(asParticipant(owner))).andExpect(status().isConflict());
		mvc.perform(delete(remove).param("version", "2").with(asParticipant(owner))).andExpect(status().isNoContent());
		assertThat(jdbc.queryForObject("SELECT deleteby FROM award_events WHERE slug='to-delete' AND deleted", String.class))
				.isEqualTo("draft-owner@example.test");
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_event_versions v JOIN award_events e ON e.id=v.event_id WHERE e.slug='to-delete'", Integer.class))
				.isEqualTo(2);
		mvc.perform(get(AWARDS + "/to-delete").with(asParticipant(owner))).andExpect(status().isNotFound());
		mvc.perform(save("to-delete", 2, config).with(asParticipant(owner))).andExpect(status().isNotFound());
		mvc.perform(post(AWARDS + "/to-delete/publish").with(asParticipant(owner)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isNotFound());
		mvc.perform(get(AWARDS).param("view", "organized").param("page", "0").with(asParticipant(owner)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
		mvc.perform(create("published-award", config).with(asParticipant(owner))).andExpect(status().isCreated());
		mvc.perform(post(AWARDS + "/published-award/publish").with(asParticipant(owner)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":1}")).andExpect(status().isOk());
		mvc.perform(delete(AWARDS + "/published-award/config/draft").param("version", "1").with(asParticipant(owner)))
				.andExpect(status().isConflict());
		mvc.perform(get(AWARDS + "/published-award").with(asParticipant(other))).andExpect(jsonPath("$.published").value(true));
		mvc.perform(delete(AWARDS + "/bdcn-digital-pioneer-2026/config/draft").param("version", "1").with(asParticipant(owner)))
				.andExpect(status().isNotFound());
	}

	@Test
	void validatesAndPreservesTheOptionalActivityContactsThroughPublication() throws Exception {
		var creator = creator("creator");
		var reader = participant("reader");
		var config = definition();
		var contacts = config.putObject("contacts").put("coordinatorEmail", "creator@example.test").put("departmentEmail", "invalid");
		mvc.perform(create("contact-award", config).with(asParticipant(creator))).andExpect(status().isBadRequest());
		contacts.remove("departmentEmail");
		mvc.perform(create("contact-award", config).with(asParticipant(creator))).andExpect(status().isCreated());
		contacts.put("departmentEmail", "department@example.test");
		mvc.perform(save("contact-award", 1, config).with(asParticipant(creator))).andExpect(status().isOk());
		mvc.perform(post(AWARDS + "/contact-award/publish").with(asParticipant(creator)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk());
		mvc.perform(get(AWARDS + "/contact-award").with(asParticipant(reader))).andExpect(status().isOk())
				.andExpect(jsonPath("$.definition.contacts.coordinatorEmail").value("creator@example.test"))
				.andExpect(jsonPath("$.definition.contacts.departmentEmail").value("department@example.test"));
	}

	@Test
	void anonymousAndMissingProfilesCannotCreate() throws Exception {
		mvc.perform(create("anonymous", definition())).andExpect(status().isUnauthorized());
		mvc.perform(create("orphan", definition()).with(asParticipant(UUID.randomUUID()))).andExpect(status().isForbidden());
		assertThat(jdbc.queryForObject("SELECT count(*) FROM award_events WHERE slug IN ('anonymous','orphan')", Integer.class))
				.isZero();
	}

	@Test
	void requiresVerifiedIdentityForBothCreationRequestsAndRetainsDraftOwnershipAfterRevocation() throws Exception {
		var outside = UUID.fromString(insertProfile("outside@example.test", "Outside", "admin"));
		var ntCreator = participant("nt-creator");
		var emailCreator = participant("email-creator");
		jdbc.update("INSERT INTO award_event_creators(nt,email) VALUES ('nt101',NULL),('different-nt','verified@example.test'),(NULL,'outside@example.test')");
		jdbc.update("""
				INSERT INTO sso_identities(tenant_id,object_id,profile_id,verified_email,nt) VALUES
				  (gen_random_uuid(),gen_random_uuid(),?,'different@example.test','NT101'),
				  (gen_random_uuid(),gen_random_uuid(),?,'VERIFIED@example.test','unlisted-nt')
				""", ntCreator, emailCreator);

		mvc.perform(get(AWARDS + "/creation/access")).andExpect(status().isUnauthorized());
		mvc.perform(get(AWARDS + "/creation/access").with(asParticipant(outside)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.canCreate").value(false));
		mvc.perform(create("denied-json", definition()).with(asParticipant(outside))).andExpect(status().isForbidden());
		var payload = json.createObjectNode().put("slug", "multipart-created").set("definition", definition());
		var request = new MockMultipartFile("request", "", MediaType.APPLICATION_JSON_VALUE,
				payload.toString().getBytes(StandardCharsets.UTF_8));
		mvc.perform(multipart(AWARDS).file(request).with(asParticipant(outside))).andExpect(status().isForbidden());
		for (UUID user : new UUID[]{ntCreator, emailCreator}) {
			mvc.perform(get(AWARDS + "/creation/access").with(asParticipant(user)))
					.andExpect(status().isOk()).andExpect(jsonPath("$.canCreate").value(true));
		}
		mvc.perform(create("nt-created", definition()).with(asParticipant(ntCreator))).andExpect(status().isCreated());
		mvc.perform(multipart(AWARDS).file(request).with(asParticipant(emailCreator))).andExpect(status().isCreated());

		jdbc.update("DELETE FROM award_event_creators WHERE nt='nt101'");
		mvc.perform(get(AWARDS + "/creation/access").with(asParticipant(ntCreator)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.canCreate").value(false));
		mvc.perform(create("denied-after-revocation", definition()).with(asParticipant(ntCreator))).andExpect(status().isForbidden());
		mvc.perform(save("nt-created", 1, definition()).with(asParticipant(ntCreator)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
		mvc.perform(post(AWARDS + "/nt-created/publish").with(asParticipant(ntCreator)).contentType(MediaType.APPLICATION_JSON)
				.content("{\"version\":2}")).andExpect(status().isOk());
		mvc.perform(get(AWARDS + "/nt-created").with(asParticipant(outside)))
				.andExpect(status().isOk()).andExpect(jsonPath("$.published").value(true));
	}

	@Test
	void allNewTracksNeedAtLeastOneNonblankDescriptionAndOtherEnglishRequirementsRemain() throws Exception {
		var user = creator("creator");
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
		var owner = creator("rubric-owner");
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
