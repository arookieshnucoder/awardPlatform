package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 通用评分的逐指标实体，对应 idea_scores，用于通用汇总。
 */
@Entity
@Table(name = "idea_scores", uniqueConstraints = @UniqueConstraint(columnNames = {"idea_id", "user_id", "criteria_id"}))
public class IdeaScore {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "idea_id", nullable = false)
	private UUID ideaId;

	@Column(name = "user_id", nullable = false)
	private UUID userId;

	@Column(name = "criteria_id", nullable = false)
	private UUID criteriaId;

	@Column(nullable = false)
	private int score;

	@Column(name = "created_at", nullable = false, updatable = false)
	private Instant createdAt = Instant.now();

	@Column(name = "updated_at", nullable = false)
	private Instant updatedAt = Instant.now();

	protected IdeaScore() {
	}

	/**
	 * 创建一个用户对一条提名的一个指标评分。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 当前用户的账号 ID
	 * @param criteriaId 评分指标 ID
	 * @param score 提交的指标分数
	 */
	public IdeaScore(UUID ideaId, UUID userId, UUID criteriaId, int score) {
		validateScore(score);
		this.ideaId = ideaId;
		this.userId = userId;
		this.criteriaId = criteriaId;
		this.score = score;
	}

	/**
	 * 校验并替换本条通用评分的分数。
	 *
	 * @param score 提交的指标分数
	 */
	public void updateScore(int score) {
		validateScore(score);
		this.score = score;
		this.updatedAt = Instant.now();
	}

	private static void validateScore(int score) {
		if (score < 1 || score > 10) {
			throw new InvalidScoreException(score);
		}
	}

	@PreUpdate
	void onUpdate() {
		this.updatedAt = Instant.now();
	}

	/**
	 * 读取通用评分明细标识。
	 *
	 * @return 评分记录 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取通用评分对应的提名。
	 *
	 * @return 提名 ID
	 */
	public UUID getIdeaId() {
		return ideaId;
	}
	/**
	 * 读取通用评分的用户。
	 *
	 * @return 评分用户账号 ID
	 */
	public UUID getUserId() {
		return userId;
	}
	/**
	 * 读取本条通用评分的指标。
	 *
	 * @return 指标 ID
	 */
	public UUID getCriteriaId() {
		return criteriaId;
	}
	/**
	 * 读取在该指标上的存档分数。
	 *
	 * @return 通用指标分数
	 */
	public int getScore() {
		return score;
	}

	public static class InvalidScoreException extends RuntimeException {
		public InvalidScoreException(int score) {
			super("Score must be between 1 and 10, got: " + score);
		}
	}
}
