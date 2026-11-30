package wtf.hackhub.infrastructure.persistence.organization;

import org.springframework.data.jpa.repository.JpaRepository;
import wtf.hackhub.domain.OrganizationMember;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 平台组织成员关系的持久化接口，供组织活动权限判定使用。
 */
public interface OrganizationMemberRepository extends JpaRepository<OrganizationMember, UUID> {

	List<OrganizationMember> findAllByOrganizationId(UUID organizationId);

	/**
	 * 查询账号的组织成员记录及角色。
	 *
	 * @param organizationId 平台组织 ID
	 * @param userId 当前用户的账号 ID
	 * @return 账号的成员关系，否则为空
	 */
	Optional<OrganizationMember> findByOrganizationIdAndUserId(UUID organizationId, UUID userId);

	/**
	 * 判断账号是否可通过组织活动的成员检查。
	 *
	 * @param organizationId 平台组织 ID
	 * @param userId 当前用户的账号 ID
	 * @return 存在成员关系时为 true
	 */
	boolean existsByOrganizationIdAndUserId(UUID organizationId, UUID userId);

	Optional<OrganizationMember> findFirstByUserId(UUID userId);

	/**
	 * 读取账号加入的所有组织，供活动可见性查询使用。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 账号的组织成员记录
	 */
	List<OrganizationMember> findAllByUserId(UUID userId);

	long countByOrganizationId(UUID organizationId);
}
