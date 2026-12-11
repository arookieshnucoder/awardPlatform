package wtf.hackhub.application.award;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.NominationFormatting;

import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public record AwardDefinition(
		@NotNull @Valid Localized title, @NotBlank @Size(max = 100) String organizer,
		@Valid Localized summary, @Valid Localized description, @Valid Localized rules,
		@Valid Localized prizes, @NotNull @Pattern(regexp = "team|individual|both") String nominationType,
		@NotEmpty @Size(max = 24) List<@NotNull @Valid Track> tracks,
		@NotBlank @Size(max = 64) String timezone, @Size(max = 5) Map<String, @NotNull @Valid Window> windows,
		@NotNull @Pattern(regexp = "separate|combined") String poolMode,
		@Size(max = 2) Map<String, @NotNull @Size(max = 40) List<@NotNull @Valid Field>> forms,
		@Valid Voting voting, @Size(max = 20) List<@NotNull @Valid Criterion> criteria,
		UUID coverImageId, UUID backgroundImageId,
		@Size(max = 2) Map<String, @NotNull @Valid VoteQuota> votingByType,
		@Size(max = 2) Map<String, @NotNull @Size(max = 24) Map<String, @NotEmpty @Size(max = 20) List<@NotNull @Valid Criterion>>> criteriaByType,
		@Valid Contacts contacts, Boolean scoringEnabled,
		@JsonInclude(JsonInclude.Include.NON_EMPTY) @Size(max = 5) List<@NotNull UUID> prizeImageIds,
		@JsonInclude(JsonInclude.Include.NON_NULL) Boolean allowMultipleNominations,
		@JsonInclude(JsonInclude.Include.NON_NULL) Boolean separateVotingRoster,
		@JsonInclude(JsonInclude.Include.NON_NULL) Boolean showVoteTotals) {
	static final int NOMINATION_TITLE_LENGTH = 200;

	public record Contacts(@Email @Size(max = 320) String coordinatorEmail,
			@Email @Size(max = 320) String departmentEmail) {
	}

	public record Localized(@NotBlank @Size(max = 5000) String en, @Size(max = 5000) String zh) {
	}

	public record Track(@NotNull @Pattern(regexp = "[a-z0-9][a-z0-9_-]{0,63}") String id,
			@NotNull @Valid Localized name, @Valid TrackDescription description) {
		boolean hasDescription() {
			return description != null && ((description.en() != null && !description.en().isBlank())
					|| (description.zh() != null && !description.zh().isBlank()));
		}
	}

	public record TrackDescription(@Size(max = 5000) String en, @Size(max = 5000) String zh) {
	}

	public record Window(@NotNull OffsetDateTime opensAt, @NotNull OffsetDateTime closesAt) {
	}

	public record TrackFieldGuidance(@Size(max = 150) String labelSuffix, @Size(max = 150) String labelSuffixZh,
			@Size(max = 1000) String help, @Size(max = 1000) String helpZh) {
	}

	public record Field(@NotNull @Pattern(regexp = "[a-z][a-z0-9_]{0,63}") String key,
			@NotBlank @Size(max = 150) String label,
			@NotNull @Pattern(regexp = "text|richText|members|select|image|attachment") String type, boolean required,
			@Min(1) @Max(5000) Integer maxWords, @Size(max = 30) List<@NotBlank @Size(max = 120) String> options,
			@Size(max = 1000) String help, @Min(1) @Max(20) Integer maxFileMiB, Boolean allowArchives,
			Boolean useTrackDescription, @Size(max = 1000) String helpZh,
			@JsonInclude(JsonInclude.Include.NON_NULL) @Min(1) Integer maxCharacters,
			@JsonInclude(JsonInclude.Include.NON_EMPTY) @Size(max = 24) Map<String, @NotNull @Valid TrackFieldGuidance> guidanceByTrack,
			@JsonInclude(JsonInclude.Include.NON_NULL) Boolean ownerOnly) {
		boolean isNominationTitle() {
			return "text".equals(type) && ("project_name".equals(key) || "team_name".equals(key));
		}

		int characterLimitCeiling() {
			int capacity = isNominationTitle() ? NOMINATION_TITLE_LENGTH : NominationFormatting.MAX_TEXT_LENGTH;
			return capacity * 85 / 100;
		}
	}

	public record Voting(@Min(1) @Max(200) int votesPerPool, boolean allowWithdrawal,
			@Min(0) @Max(200) Integer sameDepartmentLimit) {
	}

	public record Criterion(@NotBlank @Size(max = 120) String label, @Min(1) @Max(100) int weight,
			@Size(max = 120) String labelZh, @Valid Localized description) {
		public Criterion(String label, int weight) {
			this(label, weight, null, null);
		}

		boolean completeTranslations() {
			return labelZh == null && description == null
					|| labelZh != null && !labelZh.isBlank() && description != null
							&& description.en() != null && !description.en().isBlank()
							&& description.zh() != null && !description.zh().isBlank();
		}
	}

	public record VoteQuota(@NotNull @Pattern(regexp = "track|event") String scope,
			@Min(1) @Max(200) int limit, boolean allowWithdrawal) {
	}

	public AwardDefinition {
		prizeImageIds = prizeImageIds == null ? List.of() : prizeImageIds;
		windows = windows == null ? Map.of() : windows;
		forms = forms == null ? Map.of() : forms;
		criteria = criteria == null ? List.of() : criteria;
		votingByType = votingByType == null ? Map.of() : votingByType;
		criteriaByType = criteriaByType == null ? Map.of() : criteriaByType;
		if (Boolean.FALSE.equals(scoringEnabled)) {
			var enabledWindows = new HashMap<>(windows);
			enabledWindows.remove("scoring");
			windows = enabledWindows;
			criteria = List.of();
			criteriaByType = Map.of();
		}
	}

	boolean allowsScoring() {
		return !Boolean.FALSE.equals(scoringEnabled);
	}

	boolean usesSeparateVotingRoster() {
		return Boolean.TRUE.equals(separateVotingRoster);
	}

	public AwardDefinition withSeparateVotingRoster() {
		if (usesSeparateVotingRoster()) return this;
		return new AwardDefinition(title, organizer, summary, description, rules, prizes, nominationType, tracks, timezone,
				windows, poolMode, forms, voting, criteria, coverImageId, backgroundImageId, votingByType, criteriaByType,
				contacts, scoringEnabled, prizeImageIds, allowMultipleNominations, true, showVoteTotals);
	}

	void requireVotingForPublication() {
		// Older drafts may have been saved without a voting phase.
		if (scoringEnabled == null) return;
		if (!windows.containsKey("voting")) throw badRequest("Set the voting window before publishing.");
		var types = "both".equals(nominationType) ? Set.of("team", "individual") : Set.of(nominationType);
		if (voting == null && !votingByType.keySet().containsAll(types)) {
			throw badRequest("Set voting rules for each enabled nomination type before publishing.");
		}
	}

	void validateTrackDescriptions(List<Track> previousTracks) {
		var previouslyUndescribed = new HashSet<String>();
		for (var track : previousTracks) {
			if (!track.hasDescription()) previouslyUndescribed.add(track.id());
		}
		for (var track : tracks) {
			if (!track.hasDescription() && !previouslyUndescribed.contains(track.id())) {
				throw badRequest("Each new track needs a description in English or Chinese.");
			}
		}
	}

	public void validate() {
		try {
			ZoneId.of(timezone);
		} catch (java.time.DateTimeException invalid) {
			throw badRequest("Choose a valid activity time zone.");
		}
		var stages = Set.of("nomination", "resubmission", "approval", "voting", "scoring");
		for (var entry : windows.entrySet()) {
			var window = entry.getValue();
			if (!stages.contains(entry.getKey()) || !window.opensAt().isBefore(window.closesAt())) {
				throw badRequest("Each configured stage needs an opening time earlier than its deadline.");
			}
		}
		var trackIds = new HashSet<String>();
		for (var track : tracks) {
			if (!trackIds.add(track.id()) || track.name().en().length() > 120
					|| (track.name().zh() != null && track.name().zh().length() > 120)) {
				throw badRequest("Tracks need unique identifiers and names up to 120 characters.");
			}
		}
		for (var form : forms.entrySet()) {
			if (!Set.of("team", "individual").contains(form.getKey())
					|| !(nominationType.equals("both") || nominationType.equals(form.getKey()))) {
				throw badRequest("Forms must belong to enabled nomination types.");
			}
			var keys = new HashSet<String>();
			for (var field : form.getValue()) {
				if (!keys.add(field.key()) || ("select".equals(field.type())
						&& (field.options() == null || field.options().isEmpty()))) {
					throw badRequest("Form keys must be unique and choice fields need options.");
				}
				if (Boolean.TRUE.equals(field.ownerOnly()) && !"text".equals(field.type())) {
					throw badRequest("Only short-text fields can be restricted to the event creator.");
				}
				if (field.maxCharacters() != null && (!("text".equals(field.type()) || "richText".equals(field.type()))
						|| field.maxCharacters() < 1 || field.maxCharacters() > field.characterLimitCeiling())) {
					throw badRequest("Set a valid text character limit for " + field.label() + " (up to " + field.characterLimitCeiling() + ").");
				}
				var guidance = field.guidanceByTrack();
				boolean supportsGuidance = "richText".equals(field.type()) || "attachment".equals(field.type());
				if (guidance != null && !guidance.isEmpty()
						&& (!supportsGuidance || !trackIds.containsAll(guidance.keySet()))) {
					throw badRequest("Track-specific guidance requires a long-text or attachment field and registered tracks.");
				}
			}
		}
		if (voting != null && voting.sameDepartmentLimit() != null
				&& voting.sameDepartmentLimit() > voting.votesPerPool()) {
			throw badRequest("The department limit cannot exceed the vote limit per pool.");
		}
		var enabledTypes = nominationType.equals("both") ? Set.of("team", "individual") : Set.of(nominationType);
		if (!enabledTypes.containsAll(votingByType.keySet())) {
			throw badRequest("Rules must belong to enabled nomination types.");
		}
		if (voting != null && !votingByType.isEmpty()) {
			throw badRequest("Choose shared voting rules or voting rules by nomination type.");
		}
		requireEventWideScoring();
		if (!criteria.isEmpty()) validateRubric(criteria);
		if (title.en().length() > 160 || (title.zh() != null && title.zh().length() > 160)) {
			throw badRequest("The activity title must be at most 160 characters.");
		}
	}

	/** Historical editions can still be read and scored using their published rules. */
	void requireEventWideScoring() {
		if (!criteriaByType.isEmpty()) {
			throw badRequest("Save one event-wide scoring rubric for all nomination types and tracks before publishing.");
		}
	}

	private static void validateRubric(List<Criterion> rubric) {
		if (rubric.stream().anyMatch(criterion -> !criterion.completeTranslations())) {
			throw badRequest("Provide the criterion name and description in English and Chinese.");
		}
		if (rubric.stream().mapToInt(Criterion::weight).sum() != 100) {
			throw badRequest("Scoring criteria weights must add up to 100.");
		}
	}

	private static ResponseStatusException badRequest(String detail) {
		return new ResponseStatusException(HttpStatus.BAD_REQUEST, detail);
	}
}
