package wtf.hackhub.presentation.judging;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.judging.DigitalPioneerShortlist;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/hackathons/{hackathonId}/judging/scoring-shortlist")
public class DigitalPioneerShortlistController {
	private final DigitalPioneerShortlist shortlist;

	public DigitalPioneerShortlistController(DigitalPioneerShortlist shortlist) {
		this.shortlist = shortlist;
	}

	@GetMapping
	@PreAuthorize("hasRole('ADMIN') or @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication)")
	public List<DigitalPioneerShortlist.Pool> pools(@PathVariable UUID hackathonId) {
		return shortlist.pools(hackathonId);
	}

	public record Cutoff(@NotBlank String pool, @Min(1) int places) {}

	@PutMapping
	@PreAuthorize("hasRole('ADMIN')")
	public DigitalPioneerShortlist.Pool confirm(@PathVariable UUID hackathonId, @Valid @RequestBody Cutoff request) {
		return shortlist.confirm(hackathonId, request.pool(), request.places());
	}
}
