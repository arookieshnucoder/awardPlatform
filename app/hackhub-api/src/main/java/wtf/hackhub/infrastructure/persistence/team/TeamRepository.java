package wtf.hackhub.infrastructure.persistence.team;

import org.springframework.data.jpa.repository.JpaRepository;
import wtf.hackhub.domain.Team;

import java.util.List;
import java.util.UUID;

/**
 * 平台团队持久化接口，供 Team 提名、历史展示和评分摘要使用。
 */
public interface TeamRepository extends JpaRepository<Team, UUID> {
	/**
	 * 列出活动内的平台团队。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动的全部团队
	 */
	List<Team> findAllByHackathonId(UUID hackathonId);
	/**
	 * 检查活动内是否已经使用该名称。
	 *
	 * @param name 要检查的团队名称
	 * @param hackathonId 活动 ID
	 * @return 团队名称已存在时为 true
	 */
	boolean existsByNameAndHackathonId(String name, UUID hackathonId);
}
