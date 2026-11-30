package wtf.hackhub.application.idea;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;

import java.util.List;
import java.util.UUID;

/**
 * 处理 BD 提名资格、本人列表、HoD 分配列表、审批决定和审计事件。
 */
@Service
public class NominationApprovalService {
	static final String BD_NOMINATION_MESSAGE = "Only folks from the BD department can submit nominations.";

	private final NominationApprovalDirectory directory;
	private final NomineeDirectory nominees;
	private final IdeaRepository ideas;
	private final ProfileRepository profiles;
	private final IdeaMutationLock mutationLock;
	private final JdbcTemplate jdbc;
	public NominationApprovalService(NominationApprovalDirectory directory, IdeaRepository ideas,
			ProfileRepository profiles, IdeaMutationLock mutationLock, JdbcTemplate jdbc, NomineeDirectory nominees) {
		this.directory = directory;
		this.nominees = nominees;
		this.ideas = ideas;
		this.profiles = profiles;
		this.mutationLock = mutationLock;
		this.jdbc = jdbc;
	}
	/**
	 * 当前账号的提名及审批资格快照。
	 *
	 * @param canSubmit 当前账号能否提交提名
	 * @param canReview 当前账号是否具备提名审批资格
	 * @param nominatingHead 分配的 HoD 显示名
	 * @param message 用于解释资格结果的提示，可为空
	 * @param canStartNomination 是否可以打开提名表单
	 */
	public record Eligibility(boolean canSubmit, boolean canReview, String nominatingHead, String message,
			boolean canStartNomination) { }
	/**
	 * 审批请求中一条提名及其版本。
	 *
	 * @param id 待审批的提名 ID
	 * @param version 客户端读取时的审批版本
	 */
	public record Selection(UUID id, int version) { }

	/**
	 * 为使用管理员审批流程的提名构造稳定匹配键。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 与管理员账号关联的人工审批键
	 */
	static String adminSelfReviewKey(UUID userId) {
		return "admin:" + userId;
	}

	/**
	 * 根据账号角色、员工名单和审批目录确定提交及审批资格。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 用于页面入口和表单的资格响应
	 */
	@Transactional(readOnly = true)
	public Eligibility eligibility(UUID userId) {
		var profile = profiles.findById(userId);
		if (profile.isPresent() && profile.get().getRole() == Profile.Role.ADMIN) {
			return new Eligibility(true, true, profile.get().getName(), null, true);
		}
		boolean canReview = directory.nominationReviewerKey(userId).isPresent();
		if (profile.filter(nominees::isRosterParticipant).isEmpty()) {
			return new Eligibility(false, canReview, null, BD_NOMINATION_MESSAGE, false);
		}
		boolean privileged = profile.get().getRole() != Profile.Role.PARTICIPANT;
		var employee = directory.employee(userId);
		String nominatingHead = employee.map(NominationApprovalDirectory.Employee::nominatingHead).orElse(null);
		try {
			if (!privileged) directory.requireEmployee(userId);
			return new Eligibility(true, canReview, nominatingHead, null, true);
		} catch (IllegalArgumentException ex) {
			return new Eligibility(false, canReview, nominatingHead, ex.getMessage(), true);
		}
	}
	/**
	 * 查找当前账号提交过的全部提名。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 按创建时间倒序排列的本人提名记录
	 */
	@Transactional(readOnly = true)
	public List<Idea> mine(UUID userId) { return ideas.findByCreatedByOrderByCreatedAtDesc(userId); }
	/**
	 * 读取审批人有权限看到的记录。普通 HoD 按分配键筛选，管理员可查看进入审批流程的记录。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 当前审批人的可见提名
	 */
	@Transactional(readOnly = true)
	public List<Idea> assigned(UUID userId) {
		var reviewer = reviewer(userId);
		if (reviewer.admin() != null) return ideas.findByApprovalStatusIsNotNullOrderByCreatedAtDesc();
		return ideas.findByApprovalHeadKeyInOrderByCreatedAtDesc(List.of(reviewer.rosterKey())).stream()
				.filter(reviewer::canDecide).toList();
	}

	/**
	 * 一次审批操作所使用的权限信息。
	 *
	 * @param userId 当前用户的账号 ID
	 * @param rosterKey 普通 HoD 在审批名单中的匹配键
	 * @param allowRosterSelfApproval 名单是否显式允许自审
	 * @param admin 操作人为管理员时的账号资料
	 */
	private record Reviewer(UUID userId, String rosterKey, boolean allowRosterSelfApproval, Profile admin) {
		/**
		 * 判定单条提名是否属于审批权限范围，并检查普通 HoD 的自审规则。
		 *
		 * @param idea 提名实体
		 * @return 审批人有权处理该提名时为 true
		 */
		boolean canDecide(Idea idea) {
			return admin != null ? idea.getApprovalStatus() != null
					: rosterKey.equals(idea.getApprovalHeadKey()) && (!userId.equals(idea.getCreatedBy()) || allowRosterSelfApproval);
		}
	}

	/**
	 * 解析当前账号的管理员或 HoD 审批权限。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 本次请求的审批人上下文
	 */
	private Reviewer reviewer(UUID userId) {
		var admin = profiles.findById(userId).filter(profile -> profile.getRole() == Profile.Role.ADMIN).orElse(null);
		if (admin != null) return new Reviewer(userId, null, true, admin);
		String rosterKey = directory.nominationReviewerKey(userId).orElse(null);
		if (rosterKey == null) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
		return new Reviewer(userId, rosterKey, directory.allowsSelfApproval(userId), null);
	}
	/**
	 * 判断单条提名能否公开展示，或能否由提交人和分配的 HoD 查看。
	 *
	 * @param idea 提名实体
	 * @param userId 访问者账号 ID，可为空
	 * @return 符合该方法的读取规则时为 true
	 */
	public boolean canRead(Idea idea, UUID userId) {
		return idea.isApprovalPublished() || (userId != null && (idea.getCreatedBy().equals(userId)
				|| directory.nominationReviewerKey(userId).map(key -> key.equals(idea.getApprovalHeadKey())).orElse(false)));
	}
	/**
	 * 一次审批选中的待审提名。先锁定并校验全部记录及版本，再更新状态、意见和审计历史。
	 *
	 * @param userId 执行审批的账号 ID
	 * @param selections 待审批的提名 ID 和对应版本
	 * @param decision approved 或 rejected
	 * @param reason 可选意见，拒绝时必须提供
	 * @return 执行审批后的持久化提名实体
	 * @throws ResponseStatusException 权限不足、记录不存在、版本过期或已离开待审状态时
	 */
	@Transactional
	public List<Idea> decide(UUID userId, List<Selection> selections, String decision, String reason) {
		if (!("approved".equals(decision) || "rejected".equals(decision)))
			throw new IllegalArgumentException("Choose approved or rejected");
		String comment = reason == null ? "" : reason.strip();
		if (comment.length() > 2000 || ("rejected".equals(decision) && comment.isBlank()))
			throw new IllegalArgumentException("A rejection reason is required (up to 2000 characters)");
		if (selections == null || selections.isEmpty() || selections.size() > 200 || selections.stream().anyMatch(s -> s == null || s.id() == null))
			throw new IllegalArgumentException("Select between 1 and 200 nominations");
		var ids = selections.stream().map(Selection::id).distinct().sorted().toList();
		if (ids.size() != selections.size()) throw new IllegalArgumentException("Duplicate nominations are not allowed");
		var reviewer = reviewer(userId);
		ids.forEach(mutationLock::acquire);
		var selected = ids.stream().map(id -> ideas.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND))).toList();
		for (var idea : selected) {
			if (!reviewer.canDecide(idea))
				throw new ResponseStatusException(HttpStatus.FORBIDDEN);
			int version = selections.stream().filter(s -> s.id().equals(idea.getId())).findFirst().orElseThrow().version();
			if (!"pending".equals(idea.getApprovalStatus()) || version != idea.getApprovalVersion())
				throw new ResponseStatusException(HttpStatus.CONFLICT, "The nomination changed. Refresh before reviewing.");
		}
		for (var idea : selected) {
			idea.decideApproval(decision, comment, reviewer.admin() == null ? idea.getApprovalHeadName() : reviewer.admin().getName());
			record(idea, userId, decision, comment);
		}
		return ideas.saveAll(selected);
	}
	/**
	 * 先刷新关联提名，再将本次提交或审批写入 nomination_approval_events。
	 *
	 * @param idea 提名实体
	 * @param userId 执行提交或审批的账号 ID
	 * @param decision 事件类型 submitted、approved 或 rejected
	 * @param reason 此次审批意见，提交事件可为空
	 */
	public void record(Idea idea, UUID userId, String decision, String reason) {
		ideas.flush();
		jdbc.update("INSERT INTO nomination_approval_events (idea_id, actor_id, submission_version, decision, reason) VALUES (?, ?, ?, ?, ?)",
				idea.getId(), userId, idea.getApprovalVersion(), decision, reason);
	}
}
