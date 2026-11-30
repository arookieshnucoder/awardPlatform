package wtf.hackhub.infrastructure.persistence.auth;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import wtf.hackhub.domain.Profile;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 平台账号持久化接口。BD 提名和投票使用账号身份及部门资料，SSO 绑定使用邮箱存在性检查。
 */
public interface ProfileRepository extends JpaRepository<Profile, UUID> {

	Optional<Profile> findByEmail(String email);

	boolean existsByEmail(String email);

	/**
	 * 判断本地平台是否已经存在同邮箱账号，供新建 SSO 绑定前校验。
	 *
	 * @param email 准备绑定的 SSO 邮箱
	 * @return 不区分大小写的邮箱已存在时为 true
	 */
	boolean existsByEmailIgnoreCase(String email);

	// 按字面包含匹配，避免将邮箱或姓名中的百分号、下划线当作通配符。
	@Query("""
			SELECT p FROM Profile p
			WHERE LOCATE(:query, LOWER(p.name)) > 0 OR LOCATE(:query, LOWER(p.email)) > 0
			ORDER BY CASE WHEN LOWER(p.name) = :query OR LOWER(p.email) = :query THEN 0 ELSE 1 END,
			LOWER(p.name), LOWER(p.email), p.id
			""")
	List<Profile> searchByNameOrEmail(String query, Pageable pageable);

	/**
	 * 以数据库行锁读取账号，串行化同一投票人的投票写入。
	 *
	 * @param id 需要加锁的账号 ID
	 * @return 成功找到并锁定的账号，否则为空
	 */
	@Lock(LockModeType.PESSIMISTIC_WRITE)
	@Query("SELECT p FROM Profile p WHERE p.id = :id")
	Optional<Profile> findByIdForUpdate(UUID id);
}
