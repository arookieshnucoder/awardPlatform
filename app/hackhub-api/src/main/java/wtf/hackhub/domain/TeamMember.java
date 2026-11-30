package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 平台账号与团队的成员关系。BD 提名使用队长角色校验 Team 项目的提交及编辑权限。
 */
@Entity
@Table(name = "team_members", uniqueConstraints = @UniqueConstraint(columnNames = {"team_id", "user_id"}))
public class TeamMember {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "team_id", nullable = false)
	private UUID teamId;

	@Column(name = "user_id", nullable = false)
	private UUID userId;

	@Convert(converter = Role.RoleConverter.class)
	@Column(nullable = false)
	private Role role = Role.MEMBER;

	@Column(name = "joined_at", nullable = false, updatable = false)
	private Instant joinedAt = Instant.now();

	public enum Role {
		LEADER, MEMBER;

		public String toDbValue() {
			return name().toLowerCase();
		}

		@jakarta.persistence.Converter(autoApply = true)
		public static class RoleConverter implements jakarta.persistence.AttributeConverter<Role, String> {
			@Override
			public String convertToDatabaseColumn(Role role) {
				return role == null ? null : role.toDbValue();
			}

			@Override
			public Role convertToEntityAttribute(String value) {
				return value == null ? null : valueOf(value.toUpperCase());
			}
		}
	}

	protected TeamMember() {
	}

	/**
	 * 建立一个账号在团队中的正式成员关系。
	 *
	 * @param teamId 团队 ID
	 * @param userId 当前用户的账号 ID
	 * @param role 团队成员角色
	 */
	public TeamMember(UUID teamId, UUID userId, Role role) {
		this.teamId = teamId;
		this.userId = userId;
		this.role = role;
	}

	public UUID getId() {
		return id;
	}
	/**
	 * 读取关系所属团队。
	 *
	 * @return 团队 ID
	 */
	public UUID getTeamId() {
		return teamId;
	}
	/**
	 * 读取加入团队的账号。
	 *
	 * @return 成员账号 ID
	 */
	public UUID getUserId() {
		return userId;
	}
	/**
	 * 读取成员在团队内的角色。
	 *
	 * @return 队长或普通成员角色
	 */
	public Role getRole() {
		return role;
	}
	public Instant getJoinedAt() {
		return joinedAt;
	}
}
