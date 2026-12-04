package wtf.hackhub.presentation.award;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.award.AwardApprovalWorkbook;
import wtf.hackhub.application.award.AwardEvaluations;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/award-events/{slug}")
public class AwardEvaluationController {
	private final AwardEvaluations judging;
	public AwardEvaluationController(AwardEvaluations judging) {
		this.judging = judging;
	}

	public record Scores(@NotEmpty @Size(max = 20) List<@NotNull @Min(1) @Max(10) Integer> scores,
			@Size(max = 3000) String comment) {
	}

	@GetMapping("/candidates")
	public List<AwardEvaluations.Candidate> candidates(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return judging.candidates(user, slug, false);
	}

	@GetMapping("/votes/mine")
	public List<AwardEvaluations.Candidate> votes(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return judging.candidates(user, slug, true);
	}

	@PutMapping("/votes/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void vote(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		judging.vote(user, slug, id, true);
	}

	@DeleteMapping("/votes/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void withdraw(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		judging.vote(user, slug, id, false);
	}

	@GetMapping("/evaluations")
	public List<AwardEvaluations.Evaluation> evaluations(@AuthenticationPrincipal UUID user,
			@PathVariable String slug) {
		return judging.evaluations(user, slug);
	}

	@PutMapping("/evaluations/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void score(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id,
			@Valid @RequestBody Scores request) {
		judging.score(user, slug, id, request.scores(), request.comment());
	}

	@GetMapping("/results")
	public List<AwardEvaluations.Result> results(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return judging.results(user, slug);
	}

	@GetMapping("/results/{id}")
	public AwardEvaluations.ResultDetails resultDetails(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@PathVariable UUID id) {
		return judging.resultDetails(user, slug, id);
	}

	@GetMapping(value = "/results/export", produces = AwardApprovalWorkbook.MIME)
	public ResponseEntity<byte[]> exportVotes(@AuthenticationPrincipal UUID user, @PathVariable String slug) throws IOException {
		return ResponseEntity.ok().cacheControl(CacheControl.noStore())
				.header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"voting-details.xlsx\"")
				.body(judging.exportVotes(user, slug));
	}
}
