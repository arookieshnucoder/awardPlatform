package wtf.hackhub.presentation.judging;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.judging.*;
import wtf.hackhub.domain.JudgeScore;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.organization.OrganizationMemberRepository;
import wtf.hackhub.presentation.websocket.HackathonEventPublisher;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * 活动评委管理及委员会评分 HTTP 入口。将评分请求转换为业务层输入，并返回明细或汇总。
 *
 * @see SubmitJudgeScoreUseCase
 * @see GetJudgeScoresUseCase
 */
@Tag(name = "Judging", description = "Judge management and panel scoring")
@RestController
@RequestMapping("/api/v1/hackathons/{hackathonId}/judging")
public class JudgingController {

	private final InviteJudgeUseCase inviteJudgeUseCase;
	private final RemoveJudgeUseCase removeJudgeUseCase;
	private final GetHackathonJudgesUseCase getJudgesUseCase;
	private final SubmitJudgeScoreUseCase submitScoreUseCase;
	private final GetJudgeScoresUseCase getScoresUseCase;
	private final HackathonRepository hackathonRepository;
	private final OrganizationMemberRepository memberRepository;
	private final HackathonEventPublisher eventPublisher;

	public JudgingController(InviteJudgeUseCase inviteJudgeUseCase, RemoveJudgeUseCase removeJudgeUseCase,
			GetHackathonJudgesUseCase getJudgesUseCase, SubmitJudgeScoreUseCase submitScoreUseCase,
			GetJudgeScoresUseCase getScoresUseCase, HackathonRepository hackathonRepository,
			OrganizationMemberRepository memberRepository, HackathonEventPublisher eventPublisher) {
		this.inviteJudgeUseCase = inviteJudgeUseCase;
		this.removeJudgeUseCase = removeJudgeUseCase;
		this.getJudgesUseCase = getJudgesUseCase;
		this.submitScoreUseCase = submitScoreUseCase;
		this.getScoresUseCase = getScoresUseCase;
		this.hackathonRepository = hackathonRepository;
		this.memberRepository = memberRepository;
		this.eventPublisher = eventPublisher;
	}

	/**
	 * 读取活动中手动分配的评委。
	 *
	 * @param hackathonId 活动 ID
	 * @return 评委账号、姓名及邀请信息
	 */
	@Operation(summary = "List all judges for a hackathon")
	@ApiResponse(responseCode = "200", description = "Success")
	@GetMapping("/judges")
	public List<JudgeResponse> listJudges(@PathVariable UUID hackathonId) {
		return getJudgesUseCase.execute(hackathonId).stream().map(e -> new JudgeResponse(e.id(), e.hackathonId(),
				e.userId(), e.name(), e.email(), e.invitedBy(), e.invitedAt())).toList();
	}

	/**
	 * 为活动分配一名评委。
	 *
	 * @param hackathonId 活动 ID
	 * @param req 包含待分配评委账号 ID 的请求
	 * @param userId 执行分配的账号 ID
	 * @return 新建或已存在的评委分配记录
	 */
	@Operation(summary = "Invite a user as judge for a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "201", description = "Judge invited"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "403", description = "Not authorized to invite")})
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	@PostMapping("/judges")
	@ResponseStatus(HttpStatus.CREATED)
	public JudgeResponse inviteJudge(@PathVariable UUID hackathonId, @Valid @RequestBody InviteJudgeRequest req,
			@AuthenticationPrincipal UUID userId) {
		var judge = inviteJudgeUseCase.execute(hackathonId, req.userId(), userId);
		return new JudgeResponse(judge.getId(), judge.getHackathonId(), judge.getUserId(), null, null,
				judge.getInvitedBy(), judge.getInvitedAt());
	}

	/**
	 * 移除指定活动和账号之间的手动评委分配。
	 *
	 * @param hackathonId 活动 ID
	 * @param targetUserId 被操作的目标账号 ID
	 */
	@Operation(summary = "Remove a judge from a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "204", description = "Judge removed"),
			@ApiResponse(responseCode = "403", description = "Insufficient role"),
			@ApiResponse(responseCode = "404", description = "Judge not found")})
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	@DeleteMapping("/judges/{targetUserId}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void removeJudge(@PathVariable UUID hackathonId, @PathVariable UUID targetUserId) {
		removeJudgeUseCase.execute(hackathonId, targetUserId);
	}

	/**
	 * 兼容单项评分的保存入口，保存后发出评分变更事件。
	 *
	 * @param hackathonId 活动 ID
	 * @param req 提名、指标、分数及评语
	 * @param userId 当前用户的账号 ID
	 * @return 保存的单项委员会评分
	 */
	@Operation(summary = "Submit or update a judge score for an idea")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Score recorded"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "403", description = "Not a judge for this hackathon")})
	@PreAuthorize("hasRole('ADMIN') or hasRole('MANAGER') or @hackathonSecurity.isJudgeOrOrgManager(#hackathonId, authentication)")
	@PostMapping("/scores")
	public ScoreResponse submitScore(@PathVariable UUID hackathonId, @Valid @RequestBody SubmitScoreRequest req,
			@AuthenticationPrincipal UUID userId) {
		JudgeScore score = submitScoreUseCase.execute(hackathonId, req.ideaId(), userId, req.criterionId(), req.score(),
				req.comment());
		// The transactional use case has committed before notifying other clients.
		eventPublisher.publishJudgeScoresUpdated(hackathonId, req.ideaId());
		return ScoreResponse.from(score);
	}

	/**
	 * 按调用人的权限读取活动评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @param authentication 当前请求的认证信息
	 * @return 管理员可见的评分明细或评委本人的评分明细
	 */
	@Operation(summary = "Get scores for a hackathon — judges see their own, managers see all")
	@ApiResponse(responseCode = "200", description = "Success")
	@GetMapping("/scores")
	public List<ScoreResponse> getScores(@PathVariable UUID hackathonId, @AuthenticationPrincipal UUID userId,
			Authentication authentication) {
		boolean isManager = authentication.getAuthorities().stream()
				.anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")) || isManagerOrOwner(hackathonId, userId);
		return getScoresUseCase.getScoresForHackathon(hackathonId, userId, isManager).stream().map(ScoreResponse::from)
				.toList();
	}

	/**
	 * 查询当前账号在活动内可以打分的提名。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 符合评分资格的提名 ID 列表
	 */
	@GetMapping("/eligible-nominations")
	@PreAuthorize("hasRole('ADMIN') or hasRole('MANAGER') or @hackathonSecurity.isJudgeOrOrgManager(#hackathonId, authentication)")
	public List<UUID> getEligibleNominations(@PathVariable UUID hackathonId, @AuthenticationPrincipal UUID userId) {
		return submitScoreUseCase.eligibleNominations(hackathonId, userId);
	}

	/**
	 * 读取供排名页使用的活动汇总，包括委员会分数、通用评分和员工票数。
	 *
	 * @param hackathonId 活动 ID
	 * @return 每条提名的汇总评分及统计
	 */
	@Operation(summary = "Get blended score summary per idea (leaderboard view)")
	@ApiResponse(responseCode = "200", description = "Success")
	@GetMapping("/scores/summary")
	@PreAuthorize("hasRole('ADMIN') or @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication)")
	public List<ScoreSummaryResponse> getSummary(@PathVariable UUID hackathonId) {
		return getScoresUseCase
				.getSummary(hackathonId).stream().map(s -> new ScoreSummaryResponse(s.ideaId(), s.ideaTitle(),
						s.panelScore(), s.communityScore(), s.blendedScore(), s.rank(), s.judgeCount(), s.voteCount()))
				.toList();
	}

	/**
	 * 一次接收同一条提名的整份评分，保存成功后广播变更。
	 *
	 * @param hackathonId 活动 ID
	 * @param req 提名 ID、全部指标分数及选填评语
	 * @param userId 执行评分的账号 ID
	 * @return 本次保存或更新的各项评分明细
	 */
	@PostMapping("/evaluations")
	public List<ScoreResponse> submitEvaluation(@PathVariable UUID hackathonId,
			@Valid @RequestBody EvaluationRequest req, @AuthenticationPrincipal UUID userId) {
		var scores = submitScoreUseCase.submitEvaluation(
				hackathonId, req.ideaId(), userId, req.scores().stream()
						.map(s -> new SubmitJudgeScoreUseCase.CriterionScore(s.criterionId(), s.score())).toList(),
				req.comment());
		eventPublisher.publishJudgeScoresUpdated(hackathonId, req.ideaId());
		return scores.stream().map(ScoreResponse::from).toList();
	}

	/**
	 * 撤回当前评委对指定提名保存的整份评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param userId 当前用户的账号 ID
	 */
	@DeleteMapping("/evaluations/{ideaId}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void deleteEvaluation(@PathVariable UUID hackathonId, @PathVariable UUID ideaId,
			@AuthenticationPrincipal UUID userId) {
		submitScoreUseCase.deleteEvaluation(hackathonId, ideaId, userId);
		eventPublisher.publishJudgeScoresUpdated(hackathonId, ideaId);
	}

	/**
	 * 为管理员或具备组织管理权限的用户读取活动评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 活动下的全部评委评分明细
	 */
	@GetMapping("/scores/all")
	@PreAuthorize("hasRole('ADMIN') or @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication)")
	public List<ScoreResponse> getAllScores(@PathVariable UUID hackathonId, @AuthenticationPrincipal UUID userId) {
		return getScoresUseCase.getScoresForHackathon(hackathonId, userId, true).stream().map(ScoreResponse::from)
				.toList();
	}

	/**
	 * 整份评分中的一个指标及其分数。
	 *
	 * @param criterionId 评分指标 ID
	 * @param score 该指标的 1 至 10 整数分
	 */
	public record EvaluationCriterion(@NotNull UUID criterionId, @NotNull @Min(1) @Max(10) Integer score) {
	}
	/**
	 * 委员会整份评分的请求体。
	 *
	 * @param ideaId 提名 ID
	 * @param scores 当前提名必须评分的全部指标及分数
	 * @param comment 评委的可选评语
	 */
	public record EvaluationRequest(@NotNull UUID ideaId, @NotEmpty List<@NotNull @Valid EvaluationCriterion> scores,
			String comment) {
	}

	/**
	 * 判断账号是否为活动创建者或所属组织的所有者、经理。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 符合管理权限时为 true
	 */
	private boolean isManagerOrOwner(UUID hackathonId, UUID userId) {
		return hackathonRepository.findById(hackathonId).map(h -> {
			if (userId.equals(h.getCreatedBy()))
				return true;
			if (h.getOrganizationId() == null)
				return false;
			return memberRepository.findByOrganizationIdAndUserId(h.getOrganizationId(), userId)
					.map(m -> m.getRole() == wtf.hackhub.domain.OrganizationMember.Role.OWNER
							|| m.getRole() == wtf.hackhub.domain.OrganizationMember.Role.MANAGER)
					.orElse(false);
		}).orElse(false);
	}

	// ── DTOs ─────────────────────────────────────────────────────────────────

	/**
	 * 为活动手动分配评委的请求体。
	 *
	 * @param userId 被分配为评委的账号 ID
	 */
	public record InviteJudgeRequest(@NotNull UUID userId) {
	}

	/**
	 * 兼容单项评分接口的请求体。
	 *
	 * @param ideaId 提名 ID
	 * @param criterionId 评分指标 ID
	 * @param score 提交的指标分数
	 * @param comment 评委的可选评语
	 */
	public record SubmitScoreRequest(@NotNull UUID ideaId, UUID criterionId, @Min(1) @Max(10) int score,
			String comment) {
	}

	/**
	 * 手动分配的活动评委响应。
	 *
	 * @param id 评委分配记录 ID
	 * @param hackathonId 活动 ID
	 * @param userId 评委账号 ID
	 * @param name 评委显示名
	 * @param email 评委账号邮箱
	 * @param invitedBy 发出邀请的账号 ID
	 * @param invitedAt 手动分配时间
	 */
	public record JudgeResponse(UUID id, UUID hackathonId, UUID userId, String name, String email, UUID invitedBy,
			Instant invitedAt) {
	}

	/**
	 * 委员会一个指标的评分响应。
	 *
	 * @param id 委员会评分记录 ID
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 评分指标 ID
	 * @param score 提交的指标分数
	 * @param comment 评委的可选评语
	 * @param createdAt 首次提交该指标分数的时间
	 */
	public record ScoreResponse(UUID id, UUID hackathonId, UUID ideaId, UUID judgeId, UUID criterionId, int score,
			String comment, Instant createdAt) {
		/**
		 * 将持久化的单项评分转换为 HTTP 响应。
		 *
		 * @param s 委员会单项评分实体
		 * @return 可序列化的单项评分视图
		 */
		static ScoreResponse from(JudgeScore s) {
			return new ScoreResponse(s.getId(), s.getHackathonId(), s.getIdeaId(), s.getJudgeId(), s.getCriterionId(),
					s.getScore(), s.getComment(), s.getCreatedAt());
		}
	}

	/**
	 * 供排名和导出使用的单条提名评分摘要。
	 *
	 * @param ideaId 提名 ID
	 * @param ideaTitle 提名标题
	 * @param panelScore 完整委员会评分的平均加权分，可为空
	 * @param communityScore 通用评分汇总
	 * @param blendedScore 按通用活动评分模式选用或合成的分数
	 * @param rank 通用汇总名次，无分数时为 0
	 * @param judgeCount 完成全部指标的评委人数
	 * @param voteCount 员工投票总数
	 */
	public record ScoreSummaryResponse(UUID ideaId, String ideaTitle, BigDecimal panelScore, BigDecimal communityScore,
			BigDecimal blendedScore, int rank, int judgeCount, int voteCount) {
	}
}
