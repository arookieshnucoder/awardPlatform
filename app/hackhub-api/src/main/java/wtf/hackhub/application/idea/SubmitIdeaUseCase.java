package wtf.hackhub.application.idea;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.domain.AwardTrack;
import wtf.hackhub.domain.Hackathon;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.NominationDraftGeneration;
import wtf.hackhub.infrastructure.persistence.judging.JudgeScoreRepository;
import wtf.hackhub.infrastructure.persistence.organization.OrganizationMemberRepository;
import wtf.hackhub.infrastructure.persistence.team.TeamMemberRepository;
import wtf.hackhub.infrastructure.persistence.team.TeamRepository;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 处理 BD 提名创建、同赛道修改重提、换赛道替换及管理员清理。负责权限、截止时间、团队、附件和审批初始状态的校验。
 */
@Service
public class SubmitIdeaUseCase {

	private static final ObjectMapper ATTACHMENTS = new ObjectMapper();
	private static final List<String> TRACKS = List.of("Customer Values", "Innovation Breakthrough", "Collaboration to Win");
	private static final Instant RESUBMISSION_CLOSES_AT = OffsetDateTime.parse("2026-11-30T18:00:00+08:00").toInstant();
	private final Clock clock;
	private final IdeaMutationLock mutationLock;
	private final wtf.hackhub.infrastructure.storage.NominationPdfValidator pdfValidator;
	private final wtf.hackhub.application.team.CreateTeamUseCase createTeam;
	private final NomineeDirectory nomineeDirectory;
	private final NominationApprovalDirectory approvalDirectory;
	private final NominationApprovalService approvalService;

	private final IdeaRepository ideaRepository;
	private final NominationDraftGeneration draftGeneration;
	private final JudgeScoreRepository judgeScoreRepository;
	private final ProfileRepository profileRepository;
	private final HackathonRepository hackathonRepository;
	private final TeamRepository teamRepository;
	private final TeamMemberRepository teamMemberRepository;
	private final OrganizationMemberRepository orgMemberRepository;

	public SubmitIdeaUseCase(IdeaRepository ideaRepository, HackathonRepository hackathonRepository,
			TeamRepository teamRepository, TeamMemberRepository teamMemberRepository,
			OrganizationMemberRepository orgMemberRepository, ProfileRepository profileRepository,
			IdeaMutationLock mutationLock, JudgeScoreRepository judgeScoreRepository,
			NomineeDirectory nomineeDirectory, NominationApprovalDirectory approvalDirectory,
			NominationApprovalService approvalService,
			wtf.hackhub.infrastructure.storage.NominationPdfValidator pdfValidator,
			wtf.hackhub.application.team.CreateTeamUseCase createTeam, NominationDraftGeneration draftGeneration,
			Clock clock) {
		this.clock = clock;
		this.pdfValidator = pdfValidator;
		this.createTeam = createTeam;
		this.approvalDirectory = approvalDirectory;
		this.approvalService = approvalService;
		this.nomineeDirectory = nomineeDirectory;
		this.ideaRepository = ideaRepository;
		this.draftGeneration = draftGeneration;
		this.mutationLock = mutationLock;
		this.judgeScoreRepository = judgeScoreRepository;
		this.profileRepository = profileRepository;
		this.hackathonRepository = hackathonRepository;
		this.teamRepository = teamRepository;
		this.teamMemberRepository = teamMemberRepository;
		this.orgMemberRepository = orgMemberRepository;
	}

	/**
	 * 兼容通用 Idea 创建调用，以草稿状态委托给提名提交逻辑。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathonId 活动 ID
	 * @param teamId 团队 ID
	 * @param createdBy 提交人的账号 ID
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @return 已保存的提名
	 */
	@Transactional
	public Idea execute(String title, String description, UUID hackathonId, UUID teamId, UUID createdBy,
			String category, List<String> tags) {
		return executeNomination(title, description, hackathonId, teamId, createdBy, category, tags, Idea.Status.DRAFT,
				null, null, null);
	}

	/**
	 * 提交没有换赛道替换要求的新提名。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathonId 活动 ID
	 * @param teamId 团队 ID
	 * @param createdBy 提交人的账号 ID
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @return 新建并保存的提名，包含初始审批信息
	 */
	@Transactional
	public Idea executeNomination(String title, String description, UUID hackathonId, UUID teamId, UUID createdBy,
			String category, List<String> tags, Idea.Status status, String repositoryUrl, String demoUrl,
			String projectAttachments) {
		return executeNomination(title, description, hackathonId, teamId, createdBy, category, tags, status,
				repositoryUrl, demoUrl, projectAttachments, null);
	}

	/**
	 * 换赛道重提时携带的历史记录标识。
	 *
	 * @param id 待替换的被拒提名 ID
	 * @param version 客户端读取时的审批版本
	 */
	public record Replacement(@jakarta.validation.constraints.NotNull UUID id, int version) { }

	/**
	 * 创建新提名或以新赛道替换被拒提名。对同一活动、提交人和提名类别串行检查当前名额，必要时创建团队并记录送审事件。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathonId 活动 ID
	 * @param teamId 团队 ID
	 * @param createdBy 提交人的账号 ID
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 请求状态，进入审批的记录会按已提交处理
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @param replacement 要替换的旧提名及其审批版本
	 * @return 持久化后的新提名
	 * @throws ResponseStatusException 提名资格、名额、旧版本或重提时间不允许时
	 */
	@Transactional
	public Idea executeNomination(String title, String description, UUID hackathonId, UUID teamId, UUID createdBy,
			String category, List<String> tags, Idea.Status status, String repositoryUrl, String demoUrl,
			String projectAttachments, Replacement replacement) {

		// Validate hackathon exists
		Hackathon hackathon = hackathonRepository.findById(hackathonId)
				.orElseThrow(() -> new IdeaHackathonNotFoundException(hackathonId));

		var requester = profileRepository.findById(createdBy)
				.orElseThrow(() -> new IdeaAccessDeniedException(null, createdBy));
		var items = attachmentItems(projectAttachments);
		boolean teamSubmission = teamId != null || hasTeamMetadata(items);
		if (teamId != null) requireTeamCaptain(teamId, hackathonId, createdBy);
		requireNominationAccess(requester);
		// The transaction lock spans the duplicate check, implicit team creation and idea insert.
		mutationLock.acquireForCreation();
		mutationLock.acquire(UUID.nameUUIDFromBytes(("nomination:" + hackathonId + ":" + createdBy + ":"
				+ teamSubmission).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
		if (replacement != null) mutationLock.acquire(replacement.id());
		var currentNominations = ideaRepository.findByCreatedByAndHackathonId(createdBy, hackathonId).stream()
				.filter(existing -> !existing.isSuperseded() && isTeamNomination(existing) == teamSubmission).toList();
		Idea replaced = null;
		if (replacement != null) {
			if (currentNominations.size() != 1 || !currentNominations.getFirst().getId().equals(replacement.id()))
				throw new ResponseStatusException(HttpStatus.CONFLICT, "This nomination can no longer be replaced. Refresh My Nominations.");
			replaced = currentNominations.getFirst();
			if (!"rejected".equals(replaced.getApprovalStatus()) || replaced.getApprovalVersion() != replacement.version()
					|| !TRACKS.contains(category) || AwardTrack.normalize(replaced.getCategory(), replaced.getTags()).equals(category)
					|| status != Idea.Status.SUBMITTED)
				throw new ResponseStatusException(HttpStatus.CONFLICT, "Select a different track to replace your current rejected nomination.");
			requireResubmissionOpen();
		} else if (!currentNominations.isEmpty())
			throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
					"You may submit only one " + (teamSubmission ? "team" : "individual") + " nomination per award. Edit your existing nomination.");
		// Validate user is org member (if hackathon has an org)
		if (hackathon.getOrganizationId() != null
				&& !orgMemberRepository.existsByOrganizationIdAndUserId(hackathon.getOrganizationId(), createdBy)) {
			throw new IdeaAccessDeniedException(null, createdBy);
		}

		tags = normalizeTags(tags);
		var nomination = validateNominee(items, requester, createdBy);
		boolean adminSelfReview = requester.getRole() == Profile.Role.ADMIN && (teamSubmission
				|| (status != null && status != Idea.Status.DRAFT && (nomination == null
						|| createdBy.toString().equalsIgnoreCase(nomination.path("nomineeUserId").asText()))));
		boolean requiresApproval = adminSelfReview || teamSubmission || requester.getRole() == Profile.Role.PARTICIPANT
				|| approvalDirectory.allowsSelfApproval(createdBy);
		var employee = adminSelfReview ? approvalDirectory.employee(createdBy).orElse(null)
				: requiresApproval ? approvalDirectory.requireEmployee(createdBy) : null;
		String headName = adminSelfReview ? requester.getName() : employee == null ? null : employee.nominatingHead();
		if (requiresApproval) {
			applyEmployeeMetadata(items, nomination, employee, requester, createdBy, hackathonId, headName);
		} else {
			projectAttachments = nomineeDirectory.enrich(projectAttachments, true);
			if (projectAttachments != null) {
				items = attachmentItems(projectAttachments);
			}
		}
		if (teamSubmission) {
			var metadata = requireTeamMetadata(items, category);
			title = metadata.path("projectName").asText();
			description = teamDescription(metadata);
			setTeamDisplayName(metadata);
			if (teamId == null) teamId = resolveTeam(hackathonId, createdBy, title);
		} else {
			description = NominationFormatting.individualDescription(items, description);
			validateIndividualDocuments(items, hackathonId, createdBy);
		}
		Idea idea = new Idea(title, description, hackathonId, teamId, createdBy, category);
		idea.update(title, description, category, tags == null ? List.of() : tags,
				requiresApproval ? Idea.Status.SUBMITTED : status == null ? Idea.Status.DRAFT : status, repositoryUrl, demoUrl,
				requiresApproval ? items.toString() : projectAttachments);
		if (replaced != null) replaced.markSuperseded();
		if (requiresApproval) {
			idea.submitForApproval(adminSelfReview ? NominationApprovalService.adminSelfReviewKey(createdBy)
					: approvalDirectory.headKey(employee), headName);
			// record() flushes the pending insert before writing the audit row.
			idea = ideaRepository.save(idea);
			approvalService.record(idea, createdBy, "submitted", null);
			return idea;
		}
		return ideaRepository.save(idea);
	}

	/**
	 * 兼容调用端未提供审批版本的更新方式。
	 *
	 * @param ideaId 提名 ID
	 * @param requestingUserId 发起请求的账号 ID
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @return 更新后的提名实体
	 */
	@Transactional
	public Idea update(UUID ideaId, UUID requestingUserId, String title, String description, String category,
			List<String> tags, Idea.Status status, String repositoryUrl, String demoUrl, String projectAttachments) {
		return update(ideaId, requestingUserId, title, description, category, tags, status, repositoryUrl, demoUrl,
				projectAttachments, null);
	}

	/**
	 * 修改已有提名并处理同赛道重提。检查提交人、审批版本和可编辑状态，有评分或投票时额外保护影响排名的字段。
	 *
	 * @param ideaId 提名 ID
	 * @param requestingUserId 发起请求的账号 ID
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 * @param approvalVersion 现有提名的审批版本，需版本校验的提交必须提供
	 * @return 更新后保留原 ID 的提名
	 * @throws ResponseStatusException 提名已被替代、版本冲突或重提截止时
	 */
	@Transactional
	public Idea update(UUID ideaId, UUID requestingUserId, String title, String description, String category,
			List<String> tags, Idea.Status status, String repositoryUrl, String demoUrl, String projectAttachments,
			Integer approvalVersion) {
		mutationLock.acquire(ideaId);
		Idea idea = ideaRepository.findById(ideaId)
				.orElseThrow(() -> new VoteIdeaUseCase.IdeaNotFoundException(ideaId));
		if (!idea.getCreatedBy().equals(requestingUserId)) {
			throw new IdeaAccessDeniedException(ideaId, requestingUserId);
		}
		if (idea.isSuperseded())
			throw new ResponseStatusException(HttpStatus.CONFLICT, "A new nomination replaced this submission.");
		var requester = profileRepository.findById(requestingUserId)
				.orElseThrow(() -> new IdeaAccessDeniedException(ideaId, requestingUserId));
		requireNominationAccess(requester);
		boolean teamSubmission = idea.getTeamId() != null && hasTeamMetadata(attachmentItems(idea.getProjectAttachments()));
		if (idea.getTeamId() != null)
			requireTeamCaptain(idea.getTeamId(), idea.getHackathonId(), requestingUserId);
		var items = attachmentItems(projectAttachments);
		if (!teamSubmission && hasTeamMetadata(items))
			throw new IllegalArgumentException("A team nomination must belong to its original team");
		if (!java.util.Objects.equals(idea.getCategory(), category))
			throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
					"The award category cannot change after a nomination has been created.");
		boolean employeeSubmission = idea.getApprovalStatus() != null;
		if (employeeSubmission && (approvalVersion == null || approvalVersion != idea.getApprovalVersion()
				|| "approved".equals(idea.getApprovalStatus())))
			throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
					"The nomination changed or is already approved. Refresh before editing.");
		if ("rejected".equals(idea.getApprovalStatus())) {
			requireResubmissionOpen();
		}
		boolean adminSelfReview = NominationApprovalService.adminSelfReviewKey(requestingUserId)
				.equals(idea.getApprovalHeadKey());
		if (adminSelfReview && requester.getRole() != Profile.Role.ADMIN)
			throw new IdeaAccessDeniedException(ideaId, requestingUserId);
		var employee = adminSelfReview ? approvalDirectory.employee(requestingUserId).orElse(null)
				: employeeSubmission ? approvalDirectory.requireEmployee(requestingUserId) : null;
		String headName = adminSelfReview ? requester.getName() : employee == null ? null : employee.nominatingHead();
		tags = normalizeTags(tags);
		var nomination = validateNominee(items, requester, requestingUserId);
		if (employeeSubmission) {
			applyEmployeeMetadata(items, nomination, employee, requester, requestingUserId, idea.getHackathonId(), headName);
		} else {
			projectAttachments = nomineeDirectory.enrich(projectAttachments, true);
			if (projectAttachments != null) items = attachmentItems(projectAttachments);
		}
		if (teamSubmission) {
			var metadata = requireTeamMetadata(items, category);
			title = metadata.path("projectName").asText();
			description = teamDescription(metadata);
			setTeamDisplayName(metadata);
		} else if (idea.getTeamId() == null) {
			description = NominationFormatting.individualDescription(items, description);
			validateIndividualDocuments(items, idea.getHackathonId(), requestingUserId);
		}
		if (employeeSubmission || teamSubmission) projectAttachments = items.toString();
		if (idea.getVotes() > 0 || !judgeScoreRepository.findAllByIdeaId(ideaId).isEmpty()) {
			Idea proposed = new Idea(title, description, idea.getHackathonId(), idea.getTeamId(), idea.getCreatedBy(),
					category);
			proposed.update(title, description, category, tags, idea.getStatus(), repositoryUrl, demoUrl,
					projectAttachments);
			if (!wtf.hackhub.domain.AwardTrack.normalize(idea.getCategory(), idea.getTags())
					.equals(wtf.hackhub.domain.AwardTrack.normalize(category, tags))
					|| !idea.getCategory().equalsIgnoreCase(category)
					|| !VoteIdeaUseCase.nomineeId(idea).equals(VoteIdeaUseCase.nomineeId(proposed))) {
				throw new IllegalArgumentException(
						"Track and nominee cannot change after voting or committee scoring has started");
			}
		}
		Idea.Status resolvedStatus = employeeSubmission ? Idea.Status.SUBMITTED : status != null ? status : idea.getStatus();
		idea.update(title, description, category, tags, resolvedStatus, repositoryUrl, demoUrl, projectAttachments);
		if (employeeSubmission) {
			idea.submitForApproval(adminSelfReview ? NominationApprovalService.adminSelfReviewKey(requestingUserId)
					: approvalDirectory.headKey(employee), headName);
			approvalService.record(idea, requestingUserId, "submitted", null);
		}
		return ideaRepository.save(idea);
	}

	/**
	 * 按服务端时钟校验拒绝后的重提截止时间。
	 *
	 * @throws ResponseStatusException 重提窗口已关闭时
	 */
	private void requireResubmissionOpen() {
		if (!clock.instant().isBefore(RESUBMISSION_CLOSES_AT)) {
			throw new ResponseStatusException(HttpStatus.FORBIDDEN,
					"Nomination resubmissions closed at 18:00 on November 30.");
		}
	}

	/**
	 * 检查管理员权限或普通员工的名单资格。
	 *
	 * @param requester 执行操作的账号资料
	 * @throws ResponseStatusException 当前账号无提名资格时
	 */
	private void requireNominationAccess(Profile requester) {
		if (requester.getRole() != Profile.Role.ADMIN && !nomineeDirectory.isRosterParticipant(requester)) {
			throw new ResponseStatusException(HttpStatus.FORBIDDEN, NominationApprovalService.BD_NOMINATION_MESSAGE);
		}
	}

	/**
	 * 将经校验的员工身份、部门和 HoD 写入提名资料，并检查附件的所有者路径。
	 *
	 * @param items 包含业务资料和附件引用的可修改 JSON 数组
	 * @param nomination JSON 中的提名元数据项
	 * @param employee 审批目录匹配到的员工，可为空
	 * @param requester 执行操作的账号资料
	 * @param userId 当前用户的账号 ID
	 * @param hackathonId 活动 ID
	 * @param headName 分配的 HoD 显示名
	 */
	private static void applyEmployeeMetadata(ArrayNode items, ObjectNode nomination,
			NominationApprovalDirectory.Employee employee, Profile requester, UUID userId, UUID hackathonId,
			String headName) {
		String owner = userId.toString();
		String prefix = "nominations/" + hackathonId + "/" + owner + "/";
		if (nomination != null && !owner.equals(nomination.path("nomineeUserId").asText()))
			throw new IdeaAccessDeniedException(null, userId);
		for (var item : items) {
			String key = item.path("storageKey").asText("");
			if (!key.isBlank() && !key.startsWith(prefix))
				throw new IllegalArgumentException("Only your own nomination attachments may be submitted");
		}
		if (nomination == null) {
			nomination = items.addObject().put("type", "nomination").put("nomineeUserId", owner);
		}
		String name = employee == null || employee.name().isBlank() ? requester.getName() : employee.name();
		String orgUnit = employee == null || employee.orgUnit().isBlank() ? requester.getOrgCode() : employee.orgUnit();
		String email = employee == null ? requester.getEmail() : employee.email();
		nomination.put("name", name).put("nomineeOrgCode", orgUnit)
				.put("employeeEmail", email).put("nominatingHead", headName);
	}

	/**
	 * 复用当前活动下提交人负责的团队，或用项目名创建团队并将提交人设为队长。
	 *
	 * @param campaignId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @param projectName 表单中的项目名称
	 * @return 团队 ID
	 */
	private UUID resolveTeam(UUID campaignId, UUID userId, String projectName) {
		for (var membership : teamMemberRepository.findAllByHackathonIdAndUserId(campaignId, userId)) {
			var team = teamRepository.findById(membership.getTeamId()).orElseThrow();
			if (!team.getCreatedBy().equals(userId) || membership.getRole() != wtf.hackhub.domain.TeamMember.Role.LEADER)
				throw new IdeaAccessDeniedException(null, userId);
			return team.getId();
		}
		return createTeam.execute(projectName, "", campaignId, userId).getId();
	}

	/**
	 * 验证 Individual 提名中的 PDF 路径、归属和文件格式。
	 *
	 * @param attachments 待提交的附件引用列表
	 * @param campaignId 活动 ID
	 * @param ownerId 附件所有人的账号 ID
	 */
	private void validateIndividualDocuments(JsonNode attachments, UUID campaignId, UUID ownerId) {
		for (var item : attachments) {
			if (!"document".equals(item.path("type").asText())) continue;
			String key = item.path("storageKey").asText();
			if (!key.startsWith("nominations/" + campaignId + "/" + ownerId + "/")
					|| !key.matches("[A-Za-z0-9_/-]+\\.pdf") || key.contains("..") || key.contains("//"))
				throw new IllegalArgumentException("Upload your own PDF attachment (up to 10 MB).");
			pdfValidator.validate(key);
		}
	}

	/**
	 * 验证团队属于目标活动，并确认请求人既是创建人也是队长。
	 *
	 * @param teamId 团队 ID
	 * @param campaignId 活动 ID
	 * @param userId 当前用户的账号 ID
	 */
	private void requireTeamCaptain(UUID teamId, UUID campaignId, UUID userId) {
		var team = teamRepository.findById(teamId).orElseThrow(() -> new IdeaTeamNotFoundException(teamId));
		if (!team.getHackathonId().equals(campaignId))
			throw new IdeaTeamHackathonMismatchException(teamId, campaignId);
		if (!team.getCreatedBy().equals(userId) || teamMemberRepository.findByTeamIdAndUserId(teamId, userId)
				.filter(member -> member.getRole() == wtf.hackhub.domain.TeamMember.Role.LEADER).isEmpty())
			throw new IdeaAccessDeniedException(null, userId);
	}

	/**
	 * 读取提名附件及结构化资料。空输入视为空数组。
	 *
	 * @param attachments 附件 JSON 字符串，可为空
	 * @return JSON 数组
	 * @throws IllegalArgumentException JSON 无效或顶层结构不是数组时
	 */
	private static ArrayNode attachmentItems(String attachments) {
		try {
			var items = ATTACHMENTS.readTree(attachments == null || attachments.isBlank() ? "[]" : attachments);
			if (!(items instanceof ArrayNode array))
				throw new IllegalArgumentException("Nomination attachments must be an array");
			return array;
		} catch (JsonProcessingException ex) {
			throw new IllegalArgumentException("Invalid nomination attachments");
		}
	}

	/**
	 * 检查 JSON 中是否声明为 Team 提名。
	 *
	 * @param items 提名资料和附件引用
	 * @return 存在 Team 提名资料时为 true
	 */
	private static boolean hasTeamMetadata(ArrayNode items) {
		for (var item : items)
			if ("nomination".equals(item.path("type").asText())
					&& "team".equals(item.path("nominationType").asText())) return true;
		return false;
	}

	/**
	 * 从团队关联或提名 JSON 判断类别。
	 *
	 * @param idea 提名实体
	 * @return 属于 Team 提名时为 true
	 */
	private static boolean isTeamNomination(Idea idea) {
		return idea.getTeamId() != null || hasTeamMetadata(attachmentItems(idea.getProjectAttachments()));
	}

	/**
	 * 校验 Team 赛道、项目名、核心成员、回答、相片及附件引用。
	 *
	 * @param items 提名资料和附件引用
	 * @param category 提名赛道名称
	 * @return 校验通过的 Team 提名资料项
	 * @throws IllegalArgumentException 必填内容缺失或格式不符合规则时
	 */
	private static ObjectNode requireTeamMetadata(ArrayNode items, String category) {
		if (!TRACKS.contains(category))
			throw new IllegalArgumentException("Select an award category");
		ObjectNode nomination = null;
		boolean photo = false;
		for (var item : items) {
			if ("nomination".equals(item.path("type").asText())) nomination = (ObjectNode) item;
			else {
				String key = item.path("storageKey").asText();
				if (key.isBlank() || key.contains("..") || key.contains("//")
						|| !key.matches("[A-Za-z0-9_/-]+(?:\\.[A-Za-z0-9_-]+)?"))
					throw new IllegalArgumentException("Upload team attachments to your nomination storage");
				if ("screenshot".equals(item.path("type").asText())
						&& key.toLowerCase(java.util.Locale.ROOT).matches(".*\\.(png|jpe?g|webp|gif)")) photo = true;
			}
		}
		if (nomination == null || !"team".equals(nomination.path("nominationType").asText()))
			throw new IllegalArgumentException("Team nomination details are required");
		for (String field : List.of("projectName", "coreTeamMembers", "achievementSummary", "teamAchievementImpact", "cultureDemonstration"))
			if (!nomination.path(field).isTextual() || nomination.path(field).asText().isBlank())
				throw new IllegalArgumentException("Team nomination field is required: " + field);
		String coreMembers = nomination.path("coreTeamMembers").asText();
		if (coreMembers.contains("；") || coreMembers.contains("\n") || coreMembers.contains("\r")
				|| java.util.Arrays.stream(coreMembers.split(";", -1)).anyMatch(String::isBlank))
			throw new IllegalArgumentException("Enter Outlook names separated by semicolons (;), without empty names");
		if (nomination.path("projectName").asText().length() > 255)
			throw new IllegalArgumentException("Project Name must not exceed 255 characters");
		if (nomination.path("achievementSummary").asText().strip().split("(?U)\\s+").length > 200)
			throw new IllegalArgumentException("Achievement Summary must not exceed 200 words");
		if (!photo) throw new IllegalArgumentException("Team Photo is required");
		NominationFormatting.validateTeamAnswers(nomination);
		return nomination;
	}

	/**
	 * 保留提名人姓名，同时将 Team 的显示名设为填写的项目名。
	 *
	 * @param nomination JSON 中的提名元数据项
	 */
	private static void setTeamDisplayName(ObjectNode nomination) {
		nomination.put("nominatorName", nomination.path("name").asText());
		nomination.put("name", nomination.path("projectName").asText());
	}

	/**
	 * 将 Team 表单的三段答案整理为用于展示的带标题纯文本。
	 *
	 * @param nomination JSON 中的提名元数据项
	 * @return 完整的 Team 提名描述
	 */
	private static String teamDescription(JsonNode nomination) {
		return "Achievement Summary\n" + nomination.path("achievementSummary").asText()
				+ "\n\nDetails of Your Team Achievement in 2026 and Business Impact\n"
				+ nomination.path("teamAchievementImpact").asText()
				+ "\n\nHow you demonstrate BD China culture (especially on you applied category) ?\n"
				+ nomination.path("cultureDemonstration").asText();
	}

	/**
	 * 拆分和清理提名标签，保留顺序并去重。
	 *
	 * @param tags 提名标签列表
	 * @return 最多五个非空标签
	 */
	private static List<String> normalizeTags(List<String> tags) {
		if (tags == null)
			return List.of();
		List<String> normalized = tags.stream().filter(java.util.Objects::nonNull)
				.flatMap(tag -> java.util.Arrays.stream(tag.split("[,，、;；]")))
				.map(String::strip).filter(tag -> !tag.isEmpty()).distinct().toList();
		if (normalized.size() > 5)
			throw new IllegalArgumentException("Add up to 5 tags. Use 、 , ， ; or ； to separate them.");
		return normalized;
	}

	/**
	 * 验证仅包含一个被提名人，并在涉及他人时检查账号与角色权限。
	 *
	 * @param items 待提交的提名资料和附件引用
	 * @param requester 执行操作的账号资料
	 * @param requesterId 发起请求的账号 ID
	 * @return 提名资料项，未提供时为空
	 */
	private ObjectNode validateNominee(ArrayNode items, Profile requester, UUID requesterId) {
		ObjectNode nomination = null;
		for (var item : items) {
			if (!"nomination".equals(item.path("type").asText()))
				continue;
			if (nomination != null)
				throw new IllegalArgumentException("Only one nominee is allowed");
			nomination = (ObjectNode) item;
			UUID nomineeId = UUID.fromString(nomination.path("nomineeUserId").asText());
			if (nomineeId.equals(requesterId))
				continue;
			if (!profileRepository.existsById(nomineeId))
				throw new IllegalArgumentException("Nominee profile not found");
			if (requester.getRole() != Profile.Role.ADMIN && requester.getRole() != Profile.Role.MANAGER)
				throw new IdeaAccessDeniedException(null, requesterId);
		}
		return nomination;
	}

	/**
	 * 由管理员删除一条提名。
	 *
	 * @param ideaId 提名 ID
	 * @param requestingUserId 发起请求的账号 ID
	 */
	@Transactional
	public void delete(UUID ideaId, UUID requestingUserId) {
		deleteMany(List.of(ideaId), requestingUserId);
	}

	/**
	 * 在同一事务内校验权限并删除选中的提名。
	 *
	 * @param ideaIds 待处理的提名 ID 集合
	 * @param requestingUserId 发起请求的账号 ID
	 */
	@Transactional
	public void deleteMany(List<UUID> ideaIds, UUID requestingUserId) {
		requireAdmin(requestingUserId);
		if (ideaIds == null || ideaIds.isEmpty() || ideaIds.stream().anyMatch(java.util.Objects::isNull)) {
			throw new IllegalArgumentException("Select at least one nomination to delete.");
		}
		// Stable lock order prevents overlapping batches from deadlocking with each other.
		var ids = ideaIds.stream().distinct().sorted().toList();
		ids.forEach(mutationLock::acquire);
		var ideas = ids.stream().map(id -> ideaRepository.findById(id)
				.orElseThrow(() -> new VoteIdeaUseCase.IdeaNotFoundException(id))).toList();
		// Existing foreign keys cascade votes, comments and scores in the same transaction.
		ideaRepository.deleteAll(ideas);
		ideaRepository.flush();
	}

	/**
	 * 由管理员清理所有提名，并推进草稿批次以使旧草稿失效。
	 *
	 * @param requestingUserId 发起请求的账号 ID
	 * @return 删除条数及新草稿批次
	 */
	@Transactional
	public CleanupResult deleteAllNominations(UUID requestingUserId) {
		requireAdmin(requestingUserId);
		mutationLock.acquireForCleanup();
		ideaRepository.findAllIds().stream().sorted().forEach(mutationLock::acquire);
		return new CleanupResult(ideaRepository.deleteEveryNomination(), draftGeneration.advance());
	}

	/**
	 * 管理员全量清理后的结果。
	 *
	 * @param deletedCount 清理的提名总数
	 * @param generation 服务端当前草稿批次
	 */
	public record CleanupResult(int deletedCount, int generation) { }

	/**
	 * 用于客户端校验本地草稿的服务端状态。
	 *
	 * @param generation 服务端当前草稿批次
	 */
	public record DraftState(int generation) { }

	/**
	 * 读取当前服务端草稿批次。
	 *
	 * @return 客户端用于判断草稿有效性的状态
	 */
	@Transactional(readOnly = true)
	public DraftState draftState() {
		return new DraftState(draftGeneration.current());
	}

	/**
	 * 校验当前操作人具备全局管理员权限。
	 *
	 * @param requestingUserId 发起请求的账号 ID
	 */
	private void requireAdmin(UUID requestingUserId) {
		var requester = profileRepository.findById(requestingUserId)
				.orElseThrow(() -> new IdeaAccessDeniedException(null, requestingUserId));
		if (requester.getRole() != Profile.Role.ADMIN) {
			throw new IdeaAccessDeniedException(null, requestingUserId);
		}
	}

	public static class IdeaAccessDeniedException extends RuntimeException {
		public IdeaAccessDeniedException(UUID id, UUID userId) {
			super("User " + userId + " does not have permission to submit or edit idea " + id);
		}
	}
	public static class IdeaHackathonNotFoundException extends RuntimeException {
		public IdeaHackathonNotFoundException(UUID id) {
			super("Hackathon not found: " + id);
		}
	}
	public static class IdeaTeamNotFoundException extends RuntimeException {
		public IdeaTeamNotFoundException(UUID id) {
			super("Team not found: " + id);
		}
	}
	public static class IdeaTeamHackathonMismatchException extends RuntimeException {
		public IdeaTeamHackathonMismatchException(UUID teamId, UUID hackathonId) {
			super("Team " + teamId + " does not belong to hackathon " + hackathonId);
		}
	}
}
