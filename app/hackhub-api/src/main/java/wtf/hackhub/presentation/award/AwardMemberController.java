package wtf.hackhub.presentation.award;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.award.AwardWorkflowAccess;
import wtf.hackhub.application.award.AwardWorkflowAccess.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/award-events/{slug}/workflow")
public class AwardMemberController {
	private final AwardWorkflowAccess access;

	public AwardMemberController(AwardWorkflowAccess access) { this.access = access; }

	@GetMapping("/access")
	public Access access(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return access.access(user, slug);
	}

	@GetMapping("/members")
	public List<Person> members(@AuthenticationPrincipal UUID user, @PathVariable String slug, @RequestParam(defaultValue = "") String q) {
		return access.members(user, slug, q);
	}

	@GetMapping("/roster")
	public List<RosterRow> roster(@AuthenticationPrincipal UUID user, @PathVariable String slug) {
		return access.roster(user, slug);
	}

	@PostMapping("/roster")
	@ResponseStatus(HttpStatus.CREATED)
	public Member add(@AuthenticationPrincipal UUID user, @PathVariable String slug, @RequestBody @Valid Roles roles) {
		return access.saveMember(user, slug, null, roles);
	}

	@PutMapping("/roster/{profileId}")
	public Member update(@AuthenticationPrincipal UUID user, @PathVariable String slug, @PathVariable UUID profileId,
			@RequestBody @Valid Roles roles) {
		return access.saveMember(user, slug, profileId, roles);
	}
}
