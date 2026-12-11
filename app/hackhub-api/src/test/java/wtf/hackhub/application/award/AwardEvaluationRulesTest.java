package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AwardEvaluationRulesTest {
	private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
	private final AwardEvaluations.Candidate team = candidate("team", "impact");
	private final AwardEvaluations.Candidate individual = candidate("individual", "impact");

	private static AwardEvaluations.Candidate candidate(String type, String track) {
		return new AwardEvaluations.Candidate(null, "Example", type, track, "BD/IT-A", false, null);
	}

	@Test
	void typeSpecificRulesSelectOnlyTheRegisteredQuotaAndRubric() throws Exception {
		var def = json.readValue("""
				{"poolMode":"separate","votingByType":{"team":{"scope":"track","limit":5,"allowWithdrawal":true},
				     "individual":{"scope":"event","limit":5,"allowWithdrawal":false}},
				 "criteriaByType":{"team":{"impact":[{"label":"Evidence","weight":100}]}}}
				""", AwardDefinition.class);
		assertThat(AwardEvaluations.quota(def, team))
				.isEqualTo(new AwardEvaluations.Quota("team:impact", 5, null, true));
		assertThat(AwardEvaluations.quota(def, individual))
				.isEqualTo(new AwardEvaluations.Quota("individual", 5, null, false));
		assertThat(AwardEvaluations.quota(def, candidate("individual", "innovation")))
				.isEqualTo(AwardEvaluations.quota(def, individual));
		assertThat(AwardEvaluations.rubric(def, team)).containsExactly(new AwardDefinition.Criterion("Evidence", 100));
		assertThat(AwardEvaluations.rubric(def, individual)).isEmpty();
		assertThat(AwardEvaluations.rubric(def, candidate("team", "innovation"))).isEmpty();
	}

	@Test
	void sharedRulesSupportBothPoolModesAndDepartmentCaps() throws Exception {
		for (String mode : List.of("separate", "combined")) {
			var def = json.readValue("""
					{"poolMode":"%s","voting":{"votesPerPool":4,"sameDepartmentLimit":2,"allowWithdrawal":false}}
					""".formatted(mode), AwardDefinition.class);
			assertThat(AwardEvaluations.quota(def, team).departmentLimit()).isEqualTo(2);
			assertThat(AwardEvaluations.quota(def, team).equals(AwardEvaluations.quota(def, individual)))
					.isEqualTo("combined".equals(mode));
		}
		assertThat(AwardEvaluations.sameDepartment("BD/IT-X", " bd/it-Y")).isTrue();
		assertThat(AwardEvaluations.sameDepartment("BD/IT", "BD/OPS")).isFalse();
		assertThatThrownBy(() -> AwardEvaluations.sameDepartment(null, "BD/OPS"))
				.isInstanceOf(ResponseStatusException.class);
	}

	@Test
	void onlyCompleteIntegerScoresContributeAWeightedTotal() {
		var rubric = List.of(new AwardDefinition.Criterion("A", 40), new AwardDefinition.Criterion("B", 30),
				new AwardDefinition.Criterion("C", 30));
		assertThat(AwardEvaluations.total(rubric, List.of(8, 9, 9))).isEqualByComparingTo("8.60");
		assertThat(AwardEvaluations.total(rubric, List.of(1, 1, 1))).isEqualByComparingTo("1.00");
		assertThat(AwardEvaluations.total(rubric, List.of(10, 10, 10))).isEqualByComparingTo("10.00");
		for (var invalid : List.of(List.of(0, 8, 8), List.of(8, 8, 11), List.of(6, 6), Arrays.asList(null, 6, 6))) {
			assertThatThrownBy(() -> AwardEvaluations.total(rubric, invalid))
					.isInstanceOf(ResponseStatusException.class);
		}
		assertThatThrownBy(() -> AwardEvaluations.total(List.of(), List.of()))
				.isInstanceOf(ResponseStatusException.class);
	}
}
