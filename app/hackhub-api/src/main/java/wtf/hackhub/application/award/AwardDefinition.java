package wtf.hackhub.application.award;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.OffsetDateTime;
import java.time.ZoneId;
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
		UUID coverImageId, UUID backgroundImageId) {

	public record Localized(@NotBlank @Size(max = 5000) String en, @Size(max = 5000) String zh) {
	}

	public record Track(@NotNull @Pattern(regexp = "[a-z0-9][a-z0-9_-]{0,63}") String id,
			@NotNull @Valid Localized name, @Valid Localized description) {
	}

	public record Window(@NotNull OffsetDateTime opensAt, @NotNull OffsetDateTime closesAt) {
	}

	public record Field(@NotNull @Pattern(regexp = "[a-z][a-z0-9_]{0,63}") String key,
			@NotBlank @Size(max = 150) String label,
			@NotNull @Pattern(regexp = "text|richText|members|select|image|attachment") String type, boolean required,
			@Min(1) @Max(5000) Integer maxWords, @Size(max = 30) List<@NotBlank @Size(max = 120) String> options) {
	}

	public record Voting(@Min(1) @Max(200) int votesPerPool, boolean allowWithdrawal,
			@Min(0) @Max(200) Integer sameDepartmentLimit) {
	}

	public record Criterion(@NotBlank @Size(max = 120) String label, @Min(1) @Max(100) int weight) {
	}

	public AwardDefinition {
		windows = windows == null ? Map.of() : windows;
		forms = forms == null ? Map.of() : forms;
		criteria = criteria == null ? List.of() : criteria;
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
			}
		}
		if (voting != null && voting.sameDepartmentLimit() != null
				&& voting.sameDepartmentLimit() > voting.votesPerPool()) {
			throw badRequest("The department limit cannot exceed the vote limit per pool.");
		}
		if (!criteria.isEmpty() && criteria.stream().mapToInt(Criterion::weight).sum() != 100) {
			throw badRequest("Scoring criteria weights must add up to 100.");
		}
		if (title.en().length() > 160 || (title.zh() != null && title.zh().length() > 160)) {
			throw badRequest("The activity title must be at most 160 characters.");
		}
	}

	private static ResponseStatusException badRequest(String detail) {
		return new ResponseStatusException(HttpStatus.BAD_REQUEST, detail);
	}
}
