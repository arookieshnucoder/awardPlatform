package wtf.hackhub.presentation.idea;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.idea.*;
import wtf.hackhub.domain.Comment;
import wtf.hackhub.domain.Idea;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * BD 提名、HoD 审批及员工投票的 HTTP 入口。将请求 DTO 交给业务层，再将实体转换为页面使用的响应。
 *
 * @see SubmitIdeaUseCase
 * @see NominationApprovalService
 * @see VoteIdeaUseCase
 */
@Tag(name = "Ideas", description = "Idea CRUD, voting, comments, and scoring")
@RestController
public class IdeaController {

	private final SubmitIdeaUseCase submitIdeaUseCase;
	private final wtf.hackhub.presentation.websocket.HackathonEventPublisher events;
	private final NominationApprovalService approvalService;
	private final wtf.hackhub.infrastructure.persistence.idea.IdeaRepository ideaRepository;
	private final NomineeDirectory nomineeDirectory;
	private final GetIdeasUseCase getIdeasUseCase;
	private final VoteIdeaUseCase voteIdeaUseCase;
	private final CommentUseCase commentUseCase;
	private final ScoreIdeaUseCase scoreIdeaUseCase;

	public IdeaController(SubmitIdeaUseCase submitIdeaUseCase, GetIdeasUseCase getIdeasUseCase,
			VoteIdeaUseCase voteIdeaUseCase, CommentUseCase commentUseCase, ScoreIdeaUseCase scoreIdeaUseCase,
			NomineeDirectory nomineeDirectory, NominationApprovalService approvalService,
			wtf.hackhub.infrastructure.persistence.idea.IdeaRepository ideaRepository,
			wtf.hackhub.presentation.websocket.HackathonEventPublisher events) {
		this.events = events;
		this.approvalService = approvalService;
		this.ideaRepository = ideaRepository;
		this.nomineeDirectory = nomineeDirectory;
		this.submitIdeaUseCase = submitIdeaUseCase;
		this.getIdeasUseCase = getIdeasUseCase;
		this.voteIdeaUseCase = voteIdeaUseCase;
		this.commentUseCase = commentUseCase;
		this.scoreIdeaUseCase = scoreIdeaUseCase;
	}

	/**
	 * 分页获取活动下可展示的提名，并附上当前用户的投票状态。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @param userId 当前用户的账号 ID
	 * @param showcase 是否为展示页补充被提名人的姓名
	 * @return 提名响应分页
	 */
	@Operation(summary = "List ideas for a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Success"),
			@ApiResponse(responseCode = "401", description = "Not authenticated")})
	@GetMapping("/api/v1/hackathons/{hackathonId}/ideas")
	public Page<IdeaResponse> listByHackathon(@PathVariable UUID hackathonId, Pageable pageable,
			@AuthenticationPrincipal UUID userId, @RequestParam(defaultValue = "false") boolean showcase) {
		var ideas = getIdeasUseCase.listByHackathon(hackathonId, pageable);
		var votedIds = getIdeasUseCase.votedIdeaIds(ideas.getContent().stream().map(Idea::getId).toList(), userId);
		if (!showcase) return ideas.map(idea -> response(idea, votedIds.contains(idea.getId())));
		var names = nomineeDirectory.showcaseNames(ideas.getContent());
		return ideas.map(idea -> response(idea, votedIds.contains(idea.getId()), names.get(idea.getId())));
	}

	/**
	 * 查询管理员可管理的提名，包含待审和被拒记录。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @return 按创建时间及 ID 排序的管理分页
	 */
	@Operation(summary = "List nominations in all approval states for an administrator")
	@GetMapping("/api/v1/admin/hackathons/{hackathonId}/nominations")
	@PreAuthorize("hasRole('ADMIN')")
	public Page<IdeaResponse> listForManagement(@PathVariable UUID hackathonId, Pageable pageable) {
		return getIdeasUseCase.listForManagement(hackathonId, pageable).map(idea -> response(idea, false));
	}

	/**
	 * 接收 Team 或 Individual 提名。换赛道重提时，将原记录及版本传入替换逻辑。
	 *
	 * @param hackathonId 活动 ID
	 * @param req 提名内容和可选的替换信息
	 * @param userId 从认证上下文提取的提交人账号 ID
	 * @return 新建提名及其当前审批状态
	 */
	@Operation(summary = "Submit a new idea to a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "201", description = "Idea submitted"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "401", description = "Not authenticated")})
	@PostMapping("/api/v1/hackathons/{hackathonId}/ideas")
	@ResponseStatus(HttpStatus.CREATED)
	public IdeaResponse create(@PathVariable UUID hackathonId, @Valid @RequestBody CreateIdeaRequest req,
			@AuthenticationPrincipal UUID userId) {
		var idea = req.replaces() == null
				? submitIdeaUseCase.executeNomination(req.title(), req.description(), hackathonId, req.teamId(), userId,
						req.category(), req.tags(), req.status(), req.repositoryUrl(), req.demoUrl(), req.projectAttachments())
				: submitIdeaUseCase.executeNomination(req.title(), req.description(), hackathonId, req.teamId(), userId,
						req.category(), req.tags(), req.status(), req.repositoryUrl(), req.demoUrl(), req.projectAttachments(), req.replaces());
		return response(idea, false);
	}

	/**
	 * 读取单条提名，并在返回前检查公开状态或本人、审批人的访问权限。
	 *
	 * @param id 要查看的提名 ID
	 * @param userId 当前用户的账号 ID
	 * @return 提名详情和当前用户的投票状态
	 */
	@Operation(summary = "Get an idea by ID")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Success"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@GetMapping("/api/v1/ideas/{id}")
	public IdeaResponse getById(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
		var idea = ideaRepository.findById(id).orElseThrow(() -> new VoteIdeaUseCase.IdeaNotFoundException(id));
		if (!approvalService.canRead(idea, userId))
			throw new org.springframework.web.server.ResponseStatusException(HttpStatus.NOT_FOUND);
		return response(idea, getIdeasUseCase.hasVoted(id, userId));
	}

	/**
	 * 更新已有提名。同赛道重提时沿用原提名 ID，并由业务层校验版本及截止时间。
	 *
	 * @param id 现有提名 ID
	 * @param req 修改后的内容及审批版本
	 * @param userId 当前用户的账号 ID
	 * @return 更新后的提名及审批状态
	 */
	@Operation(summary = "Update an existing idea")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Updated"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@PutMapping("/api/v1/ideas/{id}")
	public IdeaResponse update(@PathVariable UUID id, @Valid @RequestBody UpdateIdeaRequest req,
			@AuthenticationPrincipal UUID userId) {
		Idea idea = submitIdeaUseCase.update(id, userId, req.title(), req.description(), req.category(), req.tags(),
				req.status() != null ? Idea.Status.valueOf(req.status().toUpperCase().replace("-", "_")) : null,
				req.repositoryUrl(), req.demoUrl(), req.projectAttachments(), req.approvalVersion());
		return response(idea, getIdeasUseCase.hasVoted(id, userId));
	}

	/**
	 * 删除一条指定提名。调用方须具备管理权限。
	 *
	 * @param id 待删除的提名 ID
	 * @param userId 当前用户的账号 ID
	 */
	@Operation(summary = "Delete an idea")
	@ApiResponses({@ApiResponse(responseCode = "204", description = "Deleted"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@DeleteMapping("/api/v1/ideas/{id}")
	@PreAuthorize("hasRole('ADMIN')")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void delete(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
		submitIdeaUseCase.delete(id, userId);
	}

	/**
	 * 批量删除选中的提名。
	 *
	 * @param req 待删除的提名 ID 列表
	 * @param userId 当前用户的账号 ID
	 */
	@Operation(summary = "Delete selected nominations as an administrator")
	@PostMapping("/api/v1/ideas/batch-delete")
	@PreAuthorize("hasRole('ADMIN')")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void deleteMany(@Valid @RequestBody DeleteIdeasRequest req, @AuthenticationPrincipal UUID userId) {
		submitIdeaUseCase.deleteMany(req.ids(), userId);
	}

	/**
	 * 执行管理员的全量提名清理，并推进草稿批次。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 删除条数和清理后的草稿批次
	 */
	@Operation(summary = "Delete all nominations and invalidate saved drafts")
	@DeleteMapping("/api/v1/admin/nominations")
	@PreAuthorize("hasRole('ADMIN')")
	public SubmitIdeaUseCase.CleanupResult deleteAll(@AuthenticationPrincipal UUID userId) {
		return submitIdeaUseCase.deleteAllNominations(userId);
	}

	/**
	 * 读取草稿有效批次，通知客户端避免缓存该响应。
	 *
	 * @param response 用于设置缓存控制头的 HTTP 响应
	 * @return 当前草稿批次
	 */
	@GetMapping("/api/v1/me/nomination-draft-state")
	public SubmitIdeaUseCase.DraftState nominationDraftState(jakarta.servlet.http.HttpServletResponse response) {
		response.setHeader("Cache-Control", "no-store");
		return submitIdeaUseCase.draftState();
	}

	/**
	 * 管理员批量删除提名的请求体。
	 *
	 * @param ids 待删除的提名 ID 列表
	 */
	public record DeleteIdeasRequest(
			@jakarta.validation.constraints.NotEmpty List<@jakarta.validation.constraints.NotNull UUID> ids) {
	}

	/**
	 * 兼容单条投票切换请求。已有票时撤回，新增或撤回成功后发送票数更新事件。
	 *
	 * @param id 投票目标提名的 ID
	 * @param userId 当前用户的账号 ID
	 * @return 操作后的本人投票状态及该提名总票数
	 */
	@Operation(summary = "Toggle a vote on an idea")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Vote toggled"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@PostMapping("/api/v1/ideas/{id}/votes")
	public VoteResponse vote(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
		VoteIdeaUseCase.Result result = voteIdeaUseCase.execute(id, userId);
		publishVote(id);
		return new VoteResponse(result.voted(), result.voteCount());
	}

	/**
	 * 提交当前用户明确选中的投票。重复提交同一提名时沿用已保存的票。
	 *
	 * @param req 本次提交的提名 ID 列表
	 * @param userId 当前用户的账号 ID
	 */
	@Operation(summary = "Record the signed-in user's votes atomically")
	@PostMapping("/api/v1/me/votes")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void submitVotes(@Valid @RequestBody SubmitVotesRequest req, @AuthenticationPrincipal UUID userId) {
		voteIdeaUseCase.submit(req.hackathonId(), req.ideaIds(), userId);
		req.ideaIds().stream().distinct().forEach(this::publishVote);
	}

	/**
	 * 投票事务完成后尝试广播新的累计票数。
	 *
	 * @param ideaId 提名 ID
	 */
	private void publishVote(UUID ideaId) {
		// The use case has committed; a broker outage must not turn a saved vote into a failed response.
		try { ideaRepository.findById(ideaId).ifPresent(idea -> events.publishVoteUpdate(idea.getHackathonId(), ideaId, idea.getVotes())); }
		catch (RuntimeException ignored) { /* Clients also revalidate totals over HTTP. */ }
	}

	/**
	 * 员工显式提交投票的请求体。
	 *
	 * @param hackathonId 本次投票所属的活动 ID，旧客户端可由提名推断
	 * @param ideaIds 本次选中的提名 ID，必须至少有一项
	 */
	public record SubmitVotesRequest(UUID hackathonId,
			@jakarta.validation.constraints.NotEmpty List<@jakarta.validation.constraints.NotNull UUID> ideaIds) {
	}

	/**
	 * 撤回当前用户投给指定提名的一票，并通知票数变化。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 当前用户的账号 ID
	 */
	@Operation(summary = "Delete one voting record belonging to the signed-in user")
	@DeleteMapping("/api/v1/me/votes/{ideaId}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void deleteVoteRecord(@PathVariable UUID ideaId, @RequestParam(required = false) UUID hackathonId,
			@AuthenticationPrincipal UUID userId) {
		voteIdeaUseCase.deleteRecord(hackathonId, ideaId, userId);
		publishVote(ideaId);
	}

	/**
	 * 清空当前登录用户在指定活动的投票记录。
	 *
	 * @param hackathonId 活动 ID，用户有多个活动的选票时必须明确指定
	 * @param userId 当前用户的账号 ID
	 */
	@Operation(summary = "Clear the signed-in user's ballot for one award")
	@DeleteMapping("/api/v1/me/votes")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void clearMyVotes(@RequestParam(required = false) UUID hackathonId, @AuthenticationPrincipal UUID userId) {
		voteIdeaUseCase.clearAll(hackathonId, userId);
	}

	/**
	 * 撤回当前用户在指定活动和赛道下的投票。
	 *
	 * @param hackathonId 活动 ID
	 * @param category 提名赛道名称
	 * @param userId 当前用户的账号 ID
	 */
	@DeleteMapping("/api/v1/hackathons/{hackathonId}/votes")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void clearTrackVotes(@PathVariable UUID hackathonId, @RequestParam String category,
			@AuthenticationPrincipal UUID userId) {
		voteIdeaUseCase.clearTrack(hackathonId, userId, category);
	}

	@Operation(summary = "List comments on an idea")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Success"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@GetMapping("/api/v1/ideas/{id}/comments")
	public List<CommentResponse> listComments(@PathVariable UUID id) {
		return commentUseCase.listForIdea(id).stream().map(CommentResponse::from).toList();
	}

	@Operation(summary = "Add a comment to an idea")
	@ApiResponses({@ApiResponse(responseCode = "201", description = "Comment added"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea not found")})
	@PostMapping("/api/v1/ideas/{id}/comments")
	@ResponseStatus(HttpStatus.CREATED)
	public CommentResponse addComment(@PathVariable UUID id, @Valid @RequestBody AddCommentRequest req,
			@AuthenticationPrincipal UUID userId) {
		return CommentResponse.from(commentUseCase.add(id, userId, req.content()));
	}

	/**
	 * 兼容通用项目评分的逐指标写入接口。BD 委员会整份评分由 JudgingController 处理。
	 *
	 * @param id 提名 ID
	 * @param req 通用评分的指标和分数
	 * @param userId 当前用户的账号 ID
	 * @return 保存后的通用评分明细
	 */
	@Operation(summary = "Submit a judge score for an idea")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Score recorded"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "404", description = "Idea or criteria not found")})
	@PostMapping("/api/v1/ideas/{id}/scores")
	public ScoreResponse score(@PathVariable UUID id, @Valid @RequestBody ScoreRequest req,
			@AuthenticationPrincipal UUID userId) {
		var s = scoreIdeaUseCase.execute(id, userId, req.criteriaId(), req.score());
		return new ScoreResponse(s.getId(), s.getIdeaId(), s.getUserId(), s.getCriteriaId(), s.getScore());
	}

	@PutMapping("/api/v1/ideas/{id}/comments/{commentId}")
	public CommentResponse updateComment(@PathVariable UUID id, @PathVariable UUID commentId,
			@Valid @RequestBody AddCommentRequest req, @AuthenticationPrincipal UUID userId) {
		return CommentResponse.from(commentUseCase.update(id, commentId, userId, req.content()));
	}

	@DeleteMapping("/api/v1/ideas/{id}/comments/{commentId}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void deleteComment(@PathVariable UUID id, @PathVariable UUID commentId,
			@AuthenticationPrincipal UUID userId) {
		commentUseCase.delete(id, commentId, userId);
	}

	/**
	 * 读取页面打开提名表单和审批入口所需的账号资格。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 能否打开表单、提交、审批及分配的 HoD 信息
	 */
	@GetMapping("/api/v1/me/nomination-eligibility")
	public NominationApprovalService.Eligibility eligibility(@AuthenticationPrincipal UUID userId) {
		return approvalService.eligibility(userId);
	}
	/**
	 * 查询当前用户提交的提名，可用于显示历史和最近审批结果。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 当前用户的提名列表
	 */
	@GetMapping("/api/v1/me/nominations")
	public List<IdeaResponse> myNominations(@AuthenticationPrincipal UUID userId) {
		return approvalService.mine(userId).stream().map(i -> response(i, false)).toList();
	}
	/**
	 * 读取当前审批人可访问的提名。
	 *
	 * @param userId HoD 或管理员的账号 ID
	 * @return 按审批权限筛选的提名列表
	 */
	@GetMapping("/api/v1/me/nomination-approvals")
	public List<IdeaResponse> assignedNominations(@AuthenticationPrincipal UUID userId) {
		return approvalService.assigned(userId).stream().map(i -> response(i, false)).toList();
	}
	/**
	 * 提交单条或批量审批，交由服务校验每条记录的权限和当前版本。
	 *
	 * @param request 提名 ID、版本、审批决定及意见
	 * @param userId 执行审批的当前账号 ID
	 * @return 完成审批后的提名响应
	 */
	@PostMapping("/api/v1/me/nomination-approvals")
	public List<IdeaResponse> decideNominations(@RequestBody ApprovalRequest request,
			@AuthenticationPrincipal UUID userId) {
		return approvalService.decide(userId, request.items(), request.decision(), request.reason())
				.stream().map(i -> response(i, false)).toList();
	}
	/**
	 * HoD 或管理员批量审批的请求体。
	 *
	 * @param items 待审提名 ID 与版本的列表
	 * @param decision approved 或 rejected
	 * @param reason 审批意见，拒绝时必填
	 */
	public record ApprovalRequest(List<NominationApprovalService.Selection> items, String decision, String reason) { }

	/**
	 * 为无额外姓名补全的请求构造提名响应。
	 *
	 * @param idea 提名实体
	 * @param voted 操作后是否仍有当前用户的投票
	 * @return 可序列化的提名视图
	 */
	private IdeaResponse response(Idea idea, boolean voted) {
		return response(idea, voted, null);
	}

	/**
	 * 组装提名响应，为旧记录补全展示资料并附加可选的被提名人姓名。
	 *
	 * @param idea 提名实体
	 * @param voted 操作后是否仍有当前用户的投票
	 * @param nomineeFullName 补充的被提名人显示名，可为空
	 * @return 带兼容资料的提名视图
	 */
	private IdeaResponse response(Idea idea, boolean voted, String nomineeFullName) {
		var result = IdeaResponse.from(idea, voted);
		return new IdeaResponse(result.id(), result.title(), result.description(), result.hackathonId(),
				result.teamId(), result.createdBy(),
				wtf.hackhub.domain.AwardTrack.normalize(result.category(), result.tags()), result.tags(),
				result.votes(), result.status(), result.attachments(), result.repositoryUrl(), result.demoUrl(),
				(idea.getApprovalStatus() == null ? nomineeDirectory.enrichLegacy(result.projectAttachments(), result.createdBy())
				: result.projectAttachments()), result.totalScore(),
				result.voteCount(), result.userHasVoted(), result.createdAt(), result.updatedAt(),
				result.approvalStatus(), result.approvalReason(), result.approvalReviewedAt(), result.approvalReviewerName(),
				result.approvalVersion(), result.approvalHeadName(), result.superseded(), nomineeFullName);
	}

	// ── DTOs ──────────────────────────────────────────────────────────────────

	/**
	 * 提名的对外响应。审批字段与通用状态并列，员工投票数与通用评分人数分别提供。
	 *
	 * @param id 提名 ID
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathonId 活动 ID
	 * @param teamId 团队 ID
	 * @param createdBy 提交人的账号 ID
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param votes 员工投票总数
	 * @param status 通用提交状态
	 * @param attachments 历史附件链接列表
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @param totalScore 通用指标评分的加权总分
	 * @param voteCount 通用指标评分的去重人数
	 * @param userHasVoted 当前用户是否已经给这条提名投票
	 * @param createdAt 提名创建时间
	 * @param updatedAt 提名最后更新时间
	 * @param approvalStatus 当前审批状态，历史记录可为空
	 * @param approvalReason 最近一次审批意见
	 * @param approvalReviewedAt 最近一次作出审批决定的时间
	 * @param approvalReviewerName 最近一次审批操作记录的显示名
	 * @param approvalVersion 客户端看到的审批版本，可用于检查并发修改
	 * @param approvalHeadName 分配的审核人显示名
	 * @param superseded 是否已被换赛道后创建的新提名替代
	 * @param nomineeFullName 补充的被提名人显示名，可为空
	 */
	public record IdeaResponse(UUID id, String title, String description, UUID hackathonId, UUID teamId, UUID createdBy,
			String category, List<String> tags, int votes, String status, List<String> attachments,
			String repositoryUrl, String demoUrl, String projectAttachments, BigDecimal totalScore, int voteCount,
			boolean userHasVoted, Instant createdAt, Instant updatedAt, String approvalStatus, String approvalReason,
			Instant approvalReviewedAt, String approvalReviewerName, int approvalVersion, String approvalHeadName,
			boolean superseded,
			@com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
			String nomineeFullName) {
		/**
		 * 把 {@link Idea} 映射为基础响应对象。
		 *
		 * @param i 用于转换的提名实体
		 * @param userHasVoted 当前用户是否已经给这条提名投票
		 * @return 尚未补充目录展示姓名的提名响应
		 */
		static IdeaResponse from(Idea i, boolean userHasVoted) {
			return new IdeaResponse(i.getId(), i.getTitle(), i.getDescription(), i.getHackathonId(), i.getTeamId(),
					i.getCreatedBy(), i.getCategory(), i.getTags(), i.getVotes(), i.getStatus().toDbValue(),
					i.getAttachments(), i.getRepositoryUrl(), i.getDemoUrl(), i.getProjectAttachments(),
					i.getTotalScore(), i.getVoteCount(), userHasVoted, i.getCreatedAt(), i.getUpdatedAt(),
					i.getApprovalStatus(), i.getApprovalReason(), i.getApprovalReviewedAt(), i.getApprovalReviewerName(),
					i.getApprovalVersion(), i.getApprovalHeadName(), i.isSuperseded(), null);
		}
	}

	public record CommentResponse(UUID id, UUID ideaId, UUID userId, String content, Instant createdAt,
			Instant updatedAt) {
		static CommentResponse from(Comment c) {
			return new CommentResponse(c.getId(), c.getIdeaId(), c.getUserId(), c.getContent(), c.getCreatedAt(),
					c.getUpdatedAt());
		}
	}

	/**
	 * 兼容切换投票接口的结果。
	 *
	 * @param voted 操作后是否仍有当前用户的投票
	 * @param voteCount 该提名操作后的员工投票总数
	 */
	public record VoteResponse(boolean voted, long voteCount) {
	}
	/**
	 * 通用评分接口的逐指标保存结果。
	 *
	 * @param id 通用评分记录 ID
	 * @param ideaId 提名 ID
	 * @param userId 评分账号 ID
	 * @param criteriaId 评分指标 ID
	 * @param score 提交的指标分数
	 */
	public record ScoreResponse(UUID id, UUID ideaId, UUID userId, UUID criteriaId, int score) {
	}

	/**
	 * 新建提名的请求体，可同时指定换赛道时要替换的原提名。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param teamId 团队 ID
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @param replaces 换赛道时要替换的被拒提名及其版本
	 */
	public record CreateIdeaRequest(@NotBlank String title, @NotBlank String description, UUID teamId,
			@NotBlank String category, List<String> tags, Idea.Status status, String repositoryUrl, String demoUrl,
			String projectAttachments, @Valid SubmitIdeaUseCase.Replacement replaces) {
	}

	/**
	 * 更新提名的请求体。拒绝后重提需要提交当前审批版本。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @param approvalVersion 客户端看到的审批版本，可用于检查并发修改
	 */
	public record UpdateIdeaRequest(@NotBlank String title, @NotBlank String description, @NotBlank String category,
			List<String> tags, String status, String repositoryUrl, String demoUrl, String projectAttachments,
			Integer approvalVersion) {
		public UpdateIdeaRequest {
			if (tags == null)
				tags = List.of();
		}
	}

	public record AddCommentRequest(@NotBlank @jakarta.validation.constraints.Size(max = 5000) String content) {
	}

	/**
	 * 通用逐指标评分的入参。
	 *
	 * @param criteriaId 评分指标 ID
	 * @param score 提交的指标分数
	 */
	public record ScoreRequest(UUID criteriaId, int score) {
	}
}
