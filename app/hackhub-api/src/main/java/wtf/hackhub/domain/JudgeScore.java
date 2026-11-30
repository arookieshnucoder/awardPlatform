package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 委员会的一条逐指标评分，对应 judge_scores。活动、提名和评委一起确定评分范围。
 */
@Entity
@Table(name = "judge_scores", uniqueConstraints = @UniqueConstraint(columnNames = {"idea_id", "judge_id",
		"criterion_id"}))
public class JudgeScore {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "hackathon_id", nullable = false)
	private UUID hackathonId;

	@Column(name = "idea_id", nullable = false)
	private UUID ideaId;

	@Column(name = "judge_id", nullable = false)
	private UUID judgeId;

	@Column(name = "criterion_id")
	private UUID criterionId;

	@Column(nullable = false)
	private int score;

	@Column(columnDefinition = "text")
	private String comment;

	@Column(name = "created_at", nullable = false, updatable = false)
	private Instant createdAt = Instant.now();

	@Column(name = "updated_at", nullable = false)
	private Instant updatedAt = Instant.now();

	protected JudgeScore() {
	}

	/**
	 * 创建评委对指定提名的一条逐指标评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 评分指标 ID，部分通用评分允许为空
	 * @param score 1 至 10 的整数分
	 * @param comment 评委的可选评语
	 */
	public JudgeScore(UUID hackathonId, UUID ideaId, UUID judgeId, UUID criterionId, int score, String comment) {
		validateScore(score);
		this.hackathonId = hackathonId;
		this.ideaId = ideaId;
		this.judgeId = judgeId;
		this.criterionId = criterionId;
		this.score = score;
		this.comment = comment;
	}

	@PreUpdate
	void onUpdate() {
		this.updatedAt = Instant.now();
	}

	/**
	 * 校验并更新已有评分的分数和评语。
	 *
	 * @param score 1 至 10 的整数分
	 * @param comment 评委的可选评语
	 */
	public void update(int score, String comment) {
		validateScore(score);
		this.score = score;
		this.comment = comment;
	}

	private static void validateScore(int score) {
		if (score < 1 || score > 10) {
			throw new InvalidScoreException(score);
		}
	}

	/**
	 * 读取委员会评分记录标识。
	 *
	 * @return 评分 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取该评分所属的活动。
	 *
	 * @return 活动 ID
	 */
	public UUID getHackathonId() {
		return hackathonId;
	}
	/**
	 * 读取被评分的提名。
	 *
	 * @return 提名 ID
	 */
	public UUID getIdeaId() {
		return ideaId;
	}
	/**
	 * 读取打分人。
	 *
	 * @return 评委账号 ID
	 */
	public UUID getJudgeId() {
		return judgeId;
	}
	/**
	 * 读取打分使用的指标。
	 *
	 * @return 指标 ID，通用评分记录可为空
	 */
	public UUID getCriterionId() {
		return criterionId;
	}
	/**
	 * 读取该指标的分数。
	 *
	 * @return 已保存的 1 至 10 整数分
	 */
	public int getScore() {
		return score;
	}
	/**
	 * 读取评委填写的意见。
	 *
	 * @return 评语，可为空
	 */
	public String getComment() {
		return comment;
	}
	/**
	 * 读取评分创建时间。
	 *
	 * @return 首次评分时间
	 */
	public Instant getCreatedAt() {
		return createdAt;
	}
	/**
	 * 读取评分最近修改时间。
	 *
	 * @return 最后一次更新时间
	 */
	public Instant getUpdatedAt() {
		return updatedAt;
	}

	public static class InvalidScoreException extends RuntimeException {
		public InvalidScoreException(int score) {
			super("Judge score must be between 1 and 10, got: " + score);
		}
	}
}
