package wtf.hackhub.presentation.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.NomineeDirectory;
import wtf.hackhub.application.idea.LegacyVotingRules;
import wtf.hackhub.application.storage.StoragePort;
import wtf.hackhub.domain.AwardTrack;
import wtf.hackhub.domain.Hackathon;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Read-only website data; private campaigns, drafts and review scores remain
 * protected.
 * 公开活动和提名展示的只读 HTTP 入口。
 */
@RestController
@RequestMapping("/api/v1/public/awards")
@Transactional(readOnly = true)
public class PublicAwardController {
	private final HackathonRepository awards;
	private final IdeaRepository ideas;
	private final NomineeDirectory nominees;
	private final StoragePort storage;
	private final ObjectMapper mapper;
	private final LegacyVotingRules votingRules;

	public PublicAwardController(HackathonRepository awards, IdeaRepository ideas, NomineeDirectory nominees,
			StoragePort storage, ObjectMapper mapper, LegacyVotingRules votingRules) {
		this.awards = awards;
		this.ideas = ideas;
		this.nominees = nominees;
		this.storage = storage;
		this.mapper = mapper;
		this.votingRules = votingRules;
	}

	/**
	 * 分页查询公开且已离开草稿状态的活动。
	 *
	 * @param pageable 分页参数
	 * @return 公开活动摘要分页
	 */
	@GetMapping
	public Page<AwardSummary> list(Pageable pageable) {
		var binding = votingRules.current();
		return awards
				.findByVisibilityAndStatusNotOrderByCreatedAtDesc(Hackathon.Visibility.PUBLIC, Hackathon.Status.DRAFT,
						pageable)
				.map(h -> new AwardSummary(h.getId(), h.getTitle(), h.getStatus().name().toLowerCase(), binding.forAward(h.getId())));
	}

	/**
	 * 列出可公开展示的活动提名，按审批和草稿状态筛选。
	 *
	 * @param id 公开活动 ID
	 * @param pageable 分页参数
	 * @return 公开提名摘要分页
	 */
	@GetMapping("/{id}/nominations")
	public Page<Nomination> nominations(@PathVariable UUID id, Pageable pageable) {
		var award = awards.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
		if (award.getVisibility() != Hackathon.Visibility.PUBLIC || award.getStatus() == Hackathon.Status.DRAFT)
			throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		return ideas.findByHackathonIdAndStatusNotOrderByCreatedAtDesc(id, Idea.Status.DRAFT, pageable)
				.map(this::nomination);
	}

	/**
	 * 把提名实体转换为公开卡片数据，并兼容历史姓名及图片引用。
	 *
	 * @param idea 提名实体
	 * @return 可公开展示的提名摘要
	 */
	private Nomination nomination(Idea idea) {
		String name = idea.getTitle();
		String orgCode = "";
		var images = new ArrayList<String>();
		try {
			var attachments = mapper.readTree(idea.getApprovalStatus() == null
					? nominees.enrichLegacy(idea.getProjectAttachments(), idea.getCreatedBy()) : idea.getProjectAttachments());
			for (var attachment : attachments) {
				if ("nomination".equals(attachment.path("type").asText())) {
					name = attachment.path("name").asText(name);
					orgCode = attachment.path("nomineeOrgCode").asText("");
				}
				if ("screenshot".equals(attachment.path("type").asText())) {
					String key = attachment.path("storageKey").asText("");
					String url = attachment.path("url").asText("");
					if (!key.isBlank()) {
						try {
							url = storage.presignedDownloadUrl("hackhub-project-attachments", key, 3600);
						} catch (RuntimeException ignored) {
							/* Keep the original URL if storage is unavailable. */ }
					}
					if (!url.isBlank())
						images.add(url);
				}
			}
		} catch (com.fasterxml.jackson.core.JsonProcessingException | IllegalArgumentException ignored) {
			// Legacy malformed metadata must not hide an otherwise published nomination.
		}
		if (idea.getAttachments() != null)
			images.addAll(idea.getAttachments());
		return new Nomination(idea.getId(), idea.getTitle(), idea.getDescription(), idea.getHackathonId(), name,
				orgCode, AwardTrack.normalize(idea.getCategory(), idea.getTags()), idea.getTags(), images,
				idea.getVotes(), idea.getStatus().toDbValue(), idea.getCreatedAt(), idea.getUpdatedAt(),
				idea.getRepositoryUrl(), idea.getDemoUrl(), idea.getTeamId() == null ? "individual" : "team");
	}

	/**
	 * 公开活动列表的一条摘要。
	 *
	 * @param id 活动 ID
	 * @param title 活动标题
	 * @param status 活动状态
	 * @param votingRules 活动使用的投票规则
	 */
	public record AwardSummary(UUID id, String title, String status, LegacyVotingRules.Rules votingRules) {
	}
	/**
	 * 未登录访问的提名卡片模型，包含可公开展示的内容和票数。
	 *
	 * @param id 提名 ID
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathon_id 活动 ID
	 * @param nominee_name 被提名人显示名
	 * @param nominee_org_code 被提名人部门代码
	 * @param category 提名赛道名称
	 * @param technologies 提名标签
	 * @param images 公开展示用的图片链接
	 * @param votes 员工投票总数
	 * @param status 通用提交状态
	 * @param created_at 创建时间
	 * @param submission_date 最近更新时间
	 * @param github_url 可选的源码仓库地址
	 * @param demo_url 可选的演示地址
	 * @param nomination_type individual 或 team
	 */
	public record Nomination(UUID id, String title, String description, UUID hackathon_id, String nominee_name,
			String nominee_org_code, String category, List<String> technologies, List<String> images, int votes,
			String status, Instant created_at, Instant submission_date, String github_url, String demo_url,
			String nomination_type) {
	}
}
