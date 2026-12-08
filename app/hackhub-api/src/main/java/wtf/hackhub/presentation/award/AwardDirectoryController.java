package wtf.hackhub.presentation.award;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import wtf.hackhub.application.award.AwardDefinition;
import wtf.hackhub.application.award.AwardDirectory;
import wtf.hackhub.application.award.AwardRosterImport;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/award-events")
public class AwardDirectoryController {
	private final AwardDirectory directory;
	private final AwardRosterImport rosterImport;

	public AwardDirectoryController(AwardDirectory directory, AwardRosterImport rosterImport) {
		this.directory = directory;
		this.rosterImport = rosterImport;
	}

	public record Creation(@NotNull @Pattern(regexp = "[a-z0-9]+(?:-[a-z0-9]+)*") @jakarta.validation.constraints.Size(max = 63) String slug,
			@NotNull @Valid AwardDefinition definition) {
	}

	public record Revision(@Min(1) int version, @NotNull @Valid AwardDefinition definition) {
	}

	public record Publication(@Min(1) int version) {
	}

	public record Image(UUID id) {
	}

	public record CreationAccess(boolean canCreate) {
	}

	@ExceptionHandler(AwardRosterImport.InvalidRoster.class)
	public ProblemDetail invalidRoster(AwardRosterImport.InvalidRoster error) {
		return ProblemDetail.forStatusAndDetail(error.getStatusCode(), error.getReason());
	}

	@GetMapping(params = {"!page", "!highlights"})
	public List<AwardDirectory.Event> list(@AuthenticationPrincipal UUID user, @RequestParam(defaultValue = "all") String view) {
		return directory.list(user, view);
	}

	@GetMapping(params = {"page", "!highlights"})
	public AwardDirectory.Page page(@AuthenticationPrincipal UUID user, @RequestParam(defaultValue = "all") String view,
			@RequestParam int page, @RequestParam(defaultValue = "all") String status,
			@RequestParam(name = "q", defaultValue = "") String search) {
		return directory.page(user, view, page, status, search);
	}

	@GetMapping(params = "highlights")
	public AwardDirectory.Highlights highlights(@AuthenticationPrincipal UUID user) {
		return directory.highlights(user);
	}

	@GetMapping("/creation/access")
	public CreationAccess creationAccess(@AuthenticationPrincipal UUID user) {
		return new CreationAccess(directory.canCreate(user));
	}

	@GetMapping("/{slug}")
	public AwardDirectory.Event detail(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return directory.get(user, slug);
	}

	@PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
	@ResponseStatus(HttpStatus.CREATED)
	public AwardDirectory.Event create(@AuthenticationPrincipal UUID user, @RequestBody @Valid Creation request) {
		return directory.create(user, request.slug(), request.definition().withSeparateVotingRoster());
	}

	@PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
	@ResponseStatus(HttpStatus.CREATED)
	public AwardDirectory.Event createWithRoster(@AuthenticationPrincipal UUID user, @RequestPart("request") @Valid Creation request,
			@RequestPart(name = "roster", required = false) MultipartFile roster,
			@RequestPart(name = "votingRoster", required = false) MultipartFile votingRoster) {
		return rosterImport.create(user, request.slug(), request.definition().withSeparateVotingRoster(), roster, votingRoster);
	}

	@PutMapping(value = "/{slug}/config/draft", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
	public AwardDirectory.Event saveWithRoster(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@RequestPart("request") @Valid Revision request, @RequestPart(name = "roster", required = false) MultipartFile roster,
			@RequestPart(name = "votingRoster", required = false) MultipartFile votingRoster) {
		return rosterImport.save(user, slug, request.version(), request.definition(), roster, votingRoster);
	}

	@PutMapping(value = "/{slug}/config/draft", consumes = MediaType.APPLICATION_JSON_VALUE)
	public AwardDirectory.Event save(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@RequestBody @Valid Revision request) {
		return directory.save(user, slug, request.version(), request.definition());
	}

	@DeleteMapping("/{slug}/config/draft")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void deleteDraft(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@RequestParam @Min(1) int version) {
		directory.deleteDraft(user, slug, version);
	}

	@PostMapping("/{slug}/publish")
	public AwardDirectory.Event publish(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@RequestBody @Valid Publication request) {
		return directory.publish(user, slug, request.version());
	}

	@PutMapping("/{slug}/follow")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void follow(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		directory.follow(user, slug, true);
	}

	@DeleteMapping("/{slug}/follow")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void unfollow(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		directory.follow(user, slug, false);
	}

	@PostMapping("/{slug}/images")
	@ResponseStatus(HttpStatus.CREATED)
	public Image upload(@AuthenticationPrincipal UUID user, @PathVariable String slug,
			@RequestParam String purpose, @RequestParam MultipartFile file) throws IOException {
		return new Image(directory.upload(user, slug, purpose, file));
	}
}
