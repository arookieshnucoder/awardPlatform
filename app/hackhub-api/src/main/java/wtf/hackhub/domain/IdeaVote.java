package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 一位用户投给一条提名的员工选票，对应 idea_votes。数据库维护与之关联的提名累计票数。
 */
@Entity
@Table(name = "idea_votes", uniqueConstraints = @UniqueConstraint(columnNames = {"idea_id", "user_id"}))
public class IdeaVote {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "idea_id", nullable = false)
	private UUID ideaId;

	@Column(name = "user_id", nullable = false)
	private UUID userId;

	@Column(name = "created_at", nullable = false, updatable = false)
	private Instant createdAt = Instant.now();

	protected IdeaVote() {
	}

	/**
	 * 构造一张新选票。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 投票人的账号 ID
	 */
	public IdeaVote(UUID ideaId, UUID userId) {
		this.ideaId = ideaId;
		this.userId = userId;
	}

	/**
	 * 读取选票标识。
	 *
	 * @return 选票 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取选票目标。
	 *
	 * @return 被投提名 ID
	 */
	public UUID getIdeaId() {
		return ideaId;
	}
	/**
	 * 读取选票归属。
	 *
	 * @return 投票人账号 ID
	 */
	public UUID getUserId() {
		return userId;
	}
	/**
	 * 读取保存选票时记录的时间。
	 *
	 * @return 首次投票时间
	 */
	public Instant getCreatedAt() {
		return createdAt;
	}
}
