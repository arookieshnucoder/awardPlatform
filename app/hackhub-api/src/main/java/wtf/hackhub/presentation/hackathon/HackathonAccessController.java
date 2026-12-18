package wtf.hackhub.presentation.hackathon;

import org.springframework.security.core.Authentication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import wtf.hackhub.application.idea.NominationApprovalDirectory;
import wtf.hackhub.infrastructure.security.HackathonSecurityService;
import wtf.hackhub.infrastructure.persistence.judging.HackathonJudgeRepository;

import java.util.UUID;
import java.util.List;

/**
 * Permission metadata only: safe to request before mounting a protected page.
 * 提供活动管理和评审权限的 HTTP 查询入口。
 */
@RestController
public class HackathonAccessController {
	private final HackathonSecurityService security;
	private final HackathonJudgeRepository judges;
	private final NominationApprovalDirectory directory;
	private final wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository campaigns;

	public HackathonAccessController(HackathonSecurityService security, HackathonJudgeRepository judges,
			NominationApprovalDirectory directory,
			wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository campaigns) {
		this.directory = directory;
		this.campaigns = campaigns;
		this.security = security;
		this.judges = judges;
	}

	/**
	 * 查询当前账号参与评审的活动。匹配到目录 HoD 时使用活动列表，其他账号使用手动分配。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 活动 ID 列表
	 */
	@GetMapping("/api/v1/profiles/me/judge-assignments")
	public List<UUID> getAssignments(@AuthenticationPrincipal UUID userId) {
		var hodKey = directory.reviewerKey(userId);
		if (hodKey.isEmpty())
			return judges.findAllByUserId(userId).stream().map(judge -> judge.getHackathonId()).toList();

		UUID excluded = NominationApprovalDirectory.isBdScoringSuspended(hodKey)
				? campaigns.findDigitalPioneerCampaignId().orElse(null) : null;
		return campaigns.findAll().stream().map(h -> h.getId()).filter(id -> !id.equals(excluded)).toList();
	}

	/**
	 * 获取当前账号对指定活动的管理和评审权限。
	 *
	 * @param id 要查询的活动 ID
	 * @param authentication 当前请求的认证信息
	 * @return 活动权限快照
	 */
	@GetMapping("/api/v1/hackathons/{id}/access")
	public Access getAccess(@PathVariable UUID id, Authentication authentication) {
		boolean canManage = security.canManage(id, authentication);
		return new Access(canManage, canManage || security.isJudgeOrOrgManager(id, authentication));
	}

	/**
	 * 活动权限响应对象。
	 *
	 * @param canManage 当前账号能否管理活动
	 * @param canReview 当前账号能否进入活动评审
	 */
	public record Access(boolean canManage, boolean canReview) {
	}
}
