package wtf.hackhub.infrastructure.persistence.team;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import wtf.hackhub.domain.TeamMember;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 团队成员关系持久化接口，供 Team 提名权限及团队关联查询使用。
 */
public interface TeamMemberRepository extends JpaRepository<TeamMember, UUID> {
	/**
	 * 读取指定团队的正式成员。
	 *
	 * @param teamId 团队 ID
	 * @return 该团队的成员关系
	 */
	List<TeamMember> findAllByTeamId(UUID teamId);
	/**
	 * 读取账号在指定团队内的成员记录和角色。
	 *
	 * @param teamId 团队 ID
	 * @param userId 当前用户的账号 ID
	 * @return 已存在的成员关系，否则为空
	 */
	Optional<TeamMember> findByTeamIdAndUserId(UUID teamId, UUID userId);
	/**
	 * 判断账号是否为该团队成员。
	 *
	 * @param teamId 团队 ID
	 * @param userId 当前用户的账号 ID
	 * @return 存在成员关系时为 true
	 */
	boolean existsByTeamIdAndUserId(UUID teamId, UUID userId);
	/**
	 * 读取账号所属的全部团队关系。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 账号在所有活动中的团队成员关系
	 */
	List<TeamMember> findAllByUserId(UUID userId);

	/**
	 * 查找同一活动下账号所在的团队。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 用于 BD Team 提名复用的成员关系
	 */
	@Query("SELECT tm FROM TeamMember tm JOIN Team t ON tm.teamId = t.id WHERE t.hackathonId = :hackathonId AND tm.userId = :userId")
	List<TeamMember> findAllByHackathonIdAndUserId(@Param("hackathonId") UUID hackathonId, @Param("userId") UUID userId);
	/**
	 * 删除指定团队的全部正式成员关系。
	 *
	 * @param teamId 团队 ID
	 */
	void deleteAllByTeamId(UUID teamId);

	/**
	 * 检查账号是否已加入当前活动中的团队。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 已在该活动参加团队时为 true
	 */
	@Query("SELECT COUNT(tm) > 0 FROM TeamMember tm JOIN Team t ON tm.teamId = t.id WHERE t.hackathonId = :hackathonId AND tm.userId = :userId")
	boolean existsByHackathonIdAndUserId(@Param("hackathonId") UUID hackathonId, @Param("userId") UUID userId);
}
