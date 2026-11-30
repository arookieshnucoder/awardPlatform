package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 活动中手动分配的评委关系，对应 hackathon_judges。
 */
@Entity
@Table(name = "hackathon_judges", uniqueConstraints = @UniqueConstraint(columnNames = {"hackathon_id", "user_id"}))
public class HackathonJudge {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "hackathon_id", nullable = false)
	private UUID hackathonId;

	@Column(name = "user_id", nullable = false)
	private UUID userId;

	@Column(name = "invited_by")
	private UUID invitedBy;

	@Column(name = "invited_at", nullable = false, updatable = false)
	private Instant invitedAt = Instant.now();

	protected HackathonJudge() {
	}

	/**
	 * 创建一条手动评委分配关系。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 被分配的评委账号 ID
	 * @param invitedBy 发出邀请的账号 ID
	 */
	public HackathonJudge(UUID hackathonId, UUID userId, UUID invitedBy) {
		this.hackathonId = hackathonId;
		this.userId = userId;
		this.invitedBy = invitedBy;
	}

	/**
	 * 读取评委分配记录标识。
	 *
	 * @return 分配 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取评委分配的活动。
	 *
	 * @return 活动 ID
	 */
	public UUID getHackathonId() {
		return hackathonId;
	}
	/**
	 * 读取被分配的评委。
	 *
	 * @return 评委账号 ID
	 */
	public UUID getUserId() {
		return userId;
	}
	/**
	 * 读取执行手动分配的人。
	 *
	 * @return 邀请者账号 ID，可为空
	 */
	public UUID getInvitedBy() {
		return invitedBy;
	}
	/**
	 * 读取执行手动分配的时间。
	 *
	 * @return 分配时间
	 */
	public Instant getInvitedAt() {
		return invitedAt;
	}
}
