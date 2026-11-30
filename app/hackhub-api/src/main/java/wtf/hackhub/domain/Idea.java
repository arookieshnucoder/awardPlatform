package wtf.hackhub.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * 活动项目和 BD 提名的持久化实体，对应 ideas 表。分别保留通用状态、HoD 审批状态、员工票数和通用评分统计。
 */
@Entity
@Table(name = "ideas")
public class Idea {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(nullable = false)
	private String title;

	@Column(nullable = false, columnDefinition = "text")
	private String description;

	@Column(name = "hackathon_id", nullable = false)
	private UUID hackathonId;

	@Column(name = "team_id")
	private UUID teamId;

	@Column(name = "created_by", nullable = false)
	private UUID createdBy;

	@Column(nullable = false)
	private String category;

	@Column(columnDefinition = "text[]")
	private List<String> tags = new ArrayList<>();

	@Column(nullable = false)
	private int votes = 0;

	@Convert(converter = Status.StatusConverter.class)
	@Column(nullable = false)
	private Status status = Status.DRAFT;

	@Column(columnDefinition = "text[]")
	private List<String> attachments = new ArrayList<>();

	@Column(name = "repository_url")
	private String repositoryUrl;

	@Column(name = "demo_url")
	private String demoUrl;

	@JdbcTypeCode(SqlTypes.JSON)
	@Column(name = "project_attachments", columnDefinition = "jsonb")
	private String projectAttachments;

	@Column(name = "total_score", precision = 5, scale = 2)
	private BigDecimal totalScore = BigDecimal.ZERO;

	@Column(name = "vote_count")
	private int voteCount = 0;

	@Column(name = "approval_status")
	private String approvalStatus;
	@Column(name = "approval_head_key")
	private String approvalHeadKey;
	@Column(name = "approval_head_name")
	private String approvalHeadName;
	@Column(name = "approval_reason", columnDefinition = "text")
	private String approvalReason;
	@Column(name = "approval_reviewed_at")
	private Instant approvalReviewedAt;
	@Column(name = "approval_reviewer_name")
	private String approvalReviewerName;
	@Column(name = "approval_version", nullable = false)
	private int approvalVersion;
	@Column(nullable = false)
	private boolean superseded;

	@Column(name = "created_at", nullable = false, updatable = false)
	private Instant createdAt = Instant.now();

	@Column(name = "updated_at", nullable = false)
	private Instant updatedAt = Instant.now();

	public enum Status {
		DRAFT, SUBMITTED, IN_PROGRESS, COMPLETED;

		public String toDbValue() {
			return name().toLowerCase().replace("_", "-");
		}

		public static Status fromDbValue(String value) {
			return valueOf(value.toUpperCase().replace("-", "_"));
		}

		@jakarta.persistence.Converter(autoApply = true)
		public static class StatusConverter implements jakarta.persistence.AttributeConverter<Status, String> {
			@Override
			public String convertToDatabaseColumn(Status status) {
				return status == null ? null : status.toDbValue();
			}

			@Override
			public Status convertToEntityAttribute(String value) {
				return value == null ? null : Status.fromDbValue(value);
			}
		}
	}

	protected Idea() {
	}

	/**
	 * 创建一条归属活动和提交人的提名实体。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param hackathonId 活动 ID
	 * @param teamId 可选的关联团队 ID
	 * @param createdBy 创建或提交该记录的账号 ID
	 * @param category 提名赛道名称
	 */
	public Idea(String title, String description, UUID hackathonId, UUID teamId, UUID createdBy, String category) {
		this.title = title;
		this.description = description;
		this.hackathonId = hackathonId;
		this.teamId = teamId;
		this.createdBy = createdBy;
		this.category = category;
	}

	@PreUpdate
	void onUpdate() {
		this.updatedAt = Instant.now();
	}

	/**
	 * 覆盖可编辑的提名内容和通用状态，保留审批信息供审批方法单独管理。
	 *
	 * @param title 提名标题
	 * @param description 提名说明文本
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @param status 通用提交状态
	 * @param repositoryUrl 可选的源码仓库链接
	 * @param demoUrl 可选的演示链接
	 * @param projectAttachments 提名资料和附件引用组成的 JSON 数组字符串
	 */
	public void update(String title, String description, String category, List<String> tags, Status status,
			String repositoryUrl, String demoUrl, String projectAttachments) {
		this.title = title;
		this.description = description;
		this.category = category;
		this.tags = tags;
		this.status = status;
		this.repositoryUrl = repositoryUrl;
		this.demoUrl = demoUrl;
		this.projectAttachments = projectAttachments;
	}

	/**
	 * 保存普通指标评分的加权分和去重人数。
	 *
	 * @param totalScore 通用评分的累计加权分
	 * @param voteCount 通用指标评分的去重人数
	 */
	public void updateScore(BigDecimal totalScore, int voteCount) {
		this.totalScore = totalScore;
		this.voteCount = voteCount;
	}

	/**
	 * 判断是否通过审批发布条件，并兼容从未进入 HoD 审批的历史数据。
	 *
	 * @return 通过审批或审批字段为空时为 true
	 */
	public boolean isApprovalPublished() {
		return approvalStatus == null || "approved".equals(approvalStatus);
	}

	/**
	 * 阻止直接对尚未通过审批发布条件的记录执行后续操作。
	 *
	 * @throws org.springframework.web.server.ResponseStatusException 未满足审批发布条件时
	 */
	public void requireApprovalPublished() {
		if (!isApprovalPublished())
			throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);
	}

	/**
	 * 分配 HoD 并将审批状态设为待审，清空上一轮意见和审核人信息并增加版本。
	 *
	 * @param headKey 审批目录中用于匹配 HoD 的键
	 * @param headName 分配的 HoD 显示名
	 */
	public void submitForApproval(String headKey, String headName) {
		approvalStatus = "pending";
		approvalHeadKey = headKey;
		approvalHeadName = headName;
		approvalReason = null;
		approvalReviewedAt = null;
		approvalReviewerName = null;
		approvalVersion++;
	}

	/**
	 * 对待审记录作出通过或拒绝决定，保存意见、操作时间和显示名，并增加版本。
	 *
	 * @param decision 提交的审批决定
	 * @param reason 审批意见或拒绝原因
	 * @param reviewerName 执行审批时记录的显示名
	 * @throws IllegalArgumentException 记录不在待审状态或决定无效时
	 */
	public void decideApproval(String decision, String reason, String reviewerName) {
		if (!"pending".equals(approvalStatus) || !("approved".equals(decision) || "rejected".equals(decision)))
			throw new IllegalArgumentException("This nomination is no longer awaiting approval");
		approvalStatus = decision;
		approvalReason = reason;
		approvalReviewedAt = Instant.now();
		approvalReviewerName = reviewerName;
		approvalVersion++;
	}

	/**
	 * 读取 HoD 审批状态。
	 *
	 * @return 待审、通过、拒绝之一，历史提名可为空
	 */
	public String getApprovalStatus() { return approvalStatus; }
	/**
	 * 读取分配给提名的 HoD 匹配键。
	 *
	 * @return 供后端识别审批人使用的键
	 */
	public String getApprovalHeadKey() { return approvalHeadKey; }
	/**
	 * 读取分配给提名的 HoD 显示名。
	 *
	 * @return 指派的 HoD 姓名
	 */
	public String getApprovalHeadName() { return approvalHeadName; }
	/**
	 * 读取最近一次审批的意见。
	 *
	 * @return 审批评论或拒绝原因，未审批时可为空
	 */
	public String getApprovalReason() { return approvalReason; }
	/**
	 * 读取最近一次作出审批决定的时间。
	 *
	 * @return 审批时间，未审批时为空
	 */
	public Instant getApprovalReviewedAt() { return approvalReviewedAt; }
	/**
	 * 读取最近审批操作的显示名。
	 *
	 * @return 审批人显示名，未审批时为空
	 */
	public String getApprovalReviewerName() { return approvalReviewerName; }
	/**
	 * 读取校验并发审批与重提的版本。
	 *
	 * @return 当前审批版本
	 */
	public int getApprovalVersion() { return approvalVersion; }
	/**
	 * 检查提名是否已被换赛道后的记录替代。
	 *
	 * @return 已被替代时为 true
	 */
	public boolean isSuperseded() { return superseded; }
	/**
	 * 标记为已被换赛道产生的新提名替代，以便后续配额检查排除旧记录。
	 */
	public void markSuperseded() { superseded = true; }

	/**
	 * 读取提名标识。
	 *
	 * @return 用于详情、投票和评分关联的提名 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取提名标题。
	 *
	 * @return Team 的项目名或 Individual 的提名标题
	 */
	public String getTitle() {
		return title;
	}
	/**
	 * 读取提名说明。
	 *
	 * @return 用于展示和兼容回填的纯文本说明
	 */
	public String getDescription() {
		return description;
	}
	/**
	 * 读取提名所属活动。
	 *
	 * @return 活动 ID
	 */
	public UUID getHackathonId() {
		return hackathonId;
	}
	/**
	 * 读取提名关联的团队。
	 *
	 * @return 团队 ID，Individual 通常为空
	 */
	public UUID getTeamId() {
		return teamId;
	}
	/**
	 * 读取该条提名的提交人账号。
	 *
	 * @return 提交人 ID
	 */
	public UUID getCreatedBy() {
		return createdBy;
	}
	/**
	 * 读取提名所在赛道。
	 *
	 * @return 保存的赛道名称
	 */
	public String getCategory() {
		return category;
	}
	/**
	 * 读取提名标签。
	 *
	 * @return 标签列表，历史赛道规范化时也会使用
	 */
	public List<String> getTags() {
		return tags;
	}
	/**
	 * 读取员工投票累计值。
	 *
	 * @return 由数据库按投票明细维护的票数
	 */
	public int getVotes() {
		return votes;
	}
	/**
	 * 读取通用提交状态。
	 *
	 * @return 活动列表和评分筛选使用的提交状态
	 */
	public Status getStatus() {
		return status;
	}
	/**
	 * 读取历史附件链接。
	 *
	 * @return 兼容用的附件 URL 列表
	 */
	public List<String> getAttachments() {
		return attachments;
	}
	/**
	 * 读取通用项目的源码链接。
	 *
	 * @return 保存的源码链接，可为空
	 */
	public String getRepositoryUrl() {
		return repositoryUrl;
	}
	/**
	 * 读取通用项目的演示链接。
	 *
	 * @return 保存的演示链接，可为空
	 */
	public String getDemoUrl() {
		return demoUrl;
	}
	/**
	 * 读取 BD 提名的结构化资料。
	 *
	 * @return 包括提名元数据、富文本和附件引用的 JSON 字符串
	 */
	public String getProjectAttachments() {
		return projectAttachments;
	}
	/**
	 * 读取通用评分的加权汇总。
	 *
	 * @return 通用评分分数
	 */
	public BigDecimal getTotalScore() {
		return totalScore;
	}
	/**
	 * 读取通用评分参与人数。
	 *
	 * @return 按通用评分明细去重的账号数
	 */
	public int getVoteCount() {
		return voteCount;
	}
	/**
	 * 读取首次创建时间。
	 *
	 * @return 提名创建时间
	 */
	public Instant getCreatedAt() {
		return createdAt;
	}
	/**
	 * 读取最近持久化更新时间。
	 *
	 * @return 提名更新时间
	 */
	public Instant getUpdatedAt() {
		return updatedAt;
	}
}
