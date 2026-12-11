package wtf.hackhub.presentation.award;

import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import wtf.hackhub.application.award.AwardApprovalWorkbook;
import wtf.hackhub.application.award.ConfiguredNominations;
import wtf.hackhub.application.award.ConfiguredNominations.*;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/award-events/{slug}")
public class ConfiguredNominationController {
	private final ConfiguredNominations nominations;
	private final AwardApprovalWorkbook workbook;

	public ConfiguredNominationController(ConfiguredNominations nominations, AwardApprovalWorkbook workbook) {
		this.nominations = nominations;
		this.workbook = workbook;
	}

	@GetMapping("/nominations/mine")
	public List<Nomination> mine(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return nominations.mine(user, slug);
	}

	@GetMapping("/nominations/submission-slots")
	public List<SubmissionSlot> submissionSlots(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return nominations.submissionSlots(user, slug);
	}

	@GetMapping("/nominations/draft")
	public Draft draft(@AuthenticationPrincipal UUID user, @PathVariable String slug, @RequestParam String nominationType,
			@RequestParam(required = false) String trackId,
			@RequestParam(required = false) UUID nominationId, @RequestParam(required = false) Integer revision) {
		return nominations.draft(user, slug, nominationType, trackId, nominationId, revision);
	}

	@PutMapping("/nominations/draft")
	public Draft saveDraft(@AuthenticationPrincipal UUID user, @PathVariable String slug, @RequestParam String nominationType,
			@RequestParam(required = false) String trackId,
			@RequestParam(required = false) UUID nominationId, @RequestParam(required = false) Integer revision,
			@Valid @RequestBody DraftInput input) {
		return nominations.saveDraft(user, slug, nominationType, trackId, nominationId, revision, input);
	}

	@GetMapping("/nominations/manage")
	public List<ManagedNomination> manage(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return nominations.manage(user, slug);
	}

	@DeleteMapping("/nominations/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void softDelete(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		nominations.softDelete(user, slug, id);
	}

	@GetMapping("/approvals")
	public List<Nomination> approvals(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return nominations.approvals(user, slug);
	}

	@PostMapping("/approvals/batch")
	public Map<String, Integer> decideBatch(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@Valid @RequestBody BatchDecision input) {
		return Map.of("processed", nominations.decideBatch(user, slug, input));
	}

	@GetMapping(value = "/approvals/export", produces = AwardApprovalWorkbook.MIME)
	public ResponseEntity<byte[]> exportApprovals(@AuthenticationPrincipal UUID user, @PathVariable String slug) throws IOException {
		return ResponseEntity.ok().cacheControl(CacheControl.noStore())
				.header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"hod-approvals.xlsx\"")
				.body(workbook.export(user, slug));
	}

	@GetMapping("/nominations/{id}")
	public Nomination detail(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		return nominations.detail(user, slug, id);
	}

	@GetMapping("/nominations/{id}/resubmit")
	public Nomination forResubmission(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		return nominations.forResubmission(user, slug, id);
	}

	@PostMapping("/nominations")
	@ResponseStatus(HttpStatus.CREATED)
	public Nomination submit(@AuthenticationPrincipal UUID user, @PathVariable String slug, @Valid @RequestBody Submission input) {
		return nominations.submit(user, slug, input);
	}

	@PutMapping("/nominations/{id}/resubmit")
	public Nomination resubmit(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id,
			@Valid @RequestBody Submission input) {
		return nominations.resubmit(user, slug, id, input);
	}

	@PostMapping("/nominations/{id}/decision")
	public Nomination decide(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id,
			@Valid @RequestBody Decision input) {
		return nominations.decide(user, slug, id, input);
	}

	@PostMapping(value = "/nomination-files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
	@ResponseStatus(HttpStatus.CREATED)
	public Uploaded upload(@AuthenticationPrincipal UUID user, @PathVariable String slug, @RequestParam String nominationType,
			@RequestParam String fieldKey, @RequestParam(required = false) UUID nominationId,
			@RequestParam MultipartFile file) throws IOException {
		return nominations.upload(user, slug, nominationType, fieldKey, nominationId, file);
	}

	@GetMapping("/nomination-files/{id}/url")
	public Map<String,String> downloadUrl(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID id) {
		return Map.of("url", nominations.fileUrl(user, slug, id));
	}
}
