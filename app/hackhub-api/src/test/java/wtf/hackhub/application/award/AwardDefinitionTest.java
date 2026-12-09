package wtf.hackhub.application.award;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.validation.Validation;
import jakarta.validation.ValidatorFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AwardDefinitionTest {
	private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();
	private static final ValidatorFactory VALIDATION = Validation.buildDefaultValidatorFactory();
	private static final String BASE = """
			{"title":{"en":"Team Award"},"organizer":"BD","timezone":"Asia/Shanghai","nominationType":"both",
			 "poolMode":"separate","tracks":[{"id":"customer","name":{"en":"Customer Values"}}]}
			""";

	@AfterAll
	static void closeValidatorFactory() {
		VALIDATION.close();
	}

	private static AwardDefinition read(String extra) throws JsonProcessingException {
		var definition = (ObjectNode) JSON.readTree(BASE);
		definition.setAll((ObjectNode) JSON.readTree(extra));
		return JSON.treeToValue(definition, AwardDefinition.class);
	}

	@ParameterizedTest
	@ValueSource(strings = {"{}", """
			{"voting":{"votesPerPool":5,"allowWithdrawal":true,"sameDepartmentLimit":2},
			 "criteria":[{"label":"Impact","weight":100}],
			 "forms":{"team":[{"key":"summary","type":"richText","label":"Summary","required":true,"maxWords":200}]},
			 "windows":{"nomination":{"opensAt":"2026-12-01T01:00:00Z","closesAt":"2026-12-12T01:00:00Z"}}}
			"""})
	void readsAndRoundTripsLegacyDefinitionsWithoutTypeSpecificRules(String legacyFields) throws Exception {
		var draft = read(legacyFields);
		assertThat(draft.votingByType()).isEmpty();
		assertThat(draft.criteriaByType()).isEmpty();
		assertThat(VALIDATION.getValidator().validate(draft)).isEmpty();
		assertDoesNotThrow(draft::validate);
		assertThat(JSON.readValue(JSON.writeValueAsBytes(draft), AwardDefinition.class)).isEqualTo(draft);
	}

	@Test
	void trackGuidanceRoundTripsForLongTextAndAttachmentsOnRegisteredTracks() throws Exception {
		var draft = read("""
				{"forms":{"team":[{"key":"values","label":"Values in Action","type":"richText","required":true,
				 "guidanceByTrack":{"customer":{"labelSuffix":"Customer outcomes","labelSuffixZh":"客户成果",
				 "help":"Describe the outcome.","helpZh":"请描述成果。"}}},
				 {"key":"attachment","label":"Supporting Attachment","type":"attachment","required":false,
				 "help":"Upload a summary.","helpZh":"请上传摘要。",
				 "guidanceByTrack":{"customer":{"help":"Include customer evidence.","helpZh":"请附上客户资料。"}}}]}}
				""");
		assertThat(VALIDATION.getValidator().validate(draft)).isEmpty();
		assertDoesNotThrow(draft::validate);
		assertThat(JSON.readValue(JSON.writeValueAsBytes(draft), AwardDefinition.class)).isEqualTo(draft);

		var json = JSON.writeValueAsString(draft);
		var wrongType = JSON.readValue(json.replace("\"richText\"", "\"text\""), AwardDefinition.class);
		var imageGuidance = JSON.readValue(json.replace("\"type\":\"attachment\"", "\"type\":\"image\""), AwardDefinition.class);
		var wrongTrack = JSON.readValue(json.replace("\"customer\":", "\"missing\":"), AwardDefinition.class);
		assertThrows(ResponseStatusException.class, wrongType::validate);
		assertThrows(ResponseStatusException.class, imageGuidance::validate);
		assertThrows(ResponseStatusException.class, wrongTrack::validate);
	}

	@Test
	void readsHistoricalTrackRubricsButRequiresOneSharedRubricForNewWrites() throws Exception {
		var draft = read("""
				{"votingByType":{"team":{"scope":"track","limit":5,"allowWithdrawal":true},
				                 "individual":{"scope":"event","limit":4,"allowWithdrawal":false}},
				 "criteriaByType":{"team":{"customer":[{"label":"Impact","weight":40},{"label":"Insight","weight":60}]},
				                   "individual":{"customer":[{"label":"Delivery","weight":100}]}}}
				""");
		assertThat(VALIDATION.getValidator().validate(draft)).isEmpty();
		assertThat(assertThrows(ResponseStatusException.class, draft::validate).getStatusCode())
				.isEqualTo(HttpStatus.BAD_REQUEST);
		var saved = JSON.readValue(JSON.writeValueAsBytes(draft), AwardDefinition.class);
		assertThat(saved).isEqualTo(draft);
		assertThat(saved.votingByType().get("individual")).isEqualTo(new AwardDefinition.VoteQuota("event", 4, false));
		assertThat(saved.criteriaByType().get("team").get("customer")).hasSize(2);
	}

	static Stream<String> conflictingRules() {
		return Stream.of(
				"""
				{"nominationType":"individual","votingByType":{"team":{"scope":"track","limit":5}}}
				""",
				"""
				{"criteriaByType":{"both":{"customer":[{"label":"Quality","weight":100}]}}}
				""",
				"""
				{"criteriaByType":{"team":{"other-track":[{"label":"Impact","weight":100}]}}}
				""",
				"""
				{"voting":{"votesPerPool":1},"votingByType":{"team":{"scope":"track","limit":5}}}
				""",
				"""
				{"criteria":[{"label":"Impact","weight":100}],
				 "criteriaByType":{"team":{"customer":[{"label":"Quality","weight":100}]}}}
				""",
				"""
				{"criteriaByType":{"individual":{"customer":[{"label":"Impact","weight":60}]},
				                   "team":{"customer":[{"label":"Impact","weight":40}]}}}
				""");
	}

	@ParameterizedTest
	@MethodSource("conflictingRules")
	void rejectsConflictingRulesAtTheServiceBoundary(String fields) throws Exception {
		var draft = read(fields);
		assertThat(VALIDATION.getValidator().validate(draft)).isEmpty();
		assertThat(assertThrows(ResponseStatusException.class, draft::validate).getStatusCode())
				.isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"{\"scope\":\"track\",\"limit\":0}", "{\"scope\":\"event\",\"limit\":201}",
			"{\"scope\":\"department\",\"limit\":1}", "{\"limit\":1}"})
	void validatesNestedQuotaAtTheRequestBoundary(String quota) throws Exception {
		var draft = read("{\"votingByType\":{\"team\":" + quota + "}}");
		assertThat(VALIDATION.getValidator().validate(draft)).isNotEmpty()
				.allMatch(issue -> issue.getPropertyPath().toString().startsWith("votingByType"));
	}

	@Test
	void rejectsAnEmptyTrackRubricAtBothBoundaries() throws Exception {
		var draft = read("{\"criteriaByType\":{\"team\":{\"customer\":[]}}}");
		assertThat(VALIDATION.getValidator().validate(draft)).isNotEmpty()
				.allMatch(issue -> issue.getPropertyPath().toString().startsWith("criteriaByType"));
		assertThat(assertThrows(ResponseStatusException.class, draft::validate).getStatusCode())
				.isEqualTo(HttpStatus.BAD_REQUEST);
	}
}
