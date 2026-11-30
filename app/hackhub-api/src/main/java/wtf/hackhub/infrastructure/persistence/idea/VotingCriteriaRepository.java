package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import wtf.hackhub.domain.VotingCriteria;

import java.util.List;
import java.util.UUID;

/**
 * 活动评分指标的持久化接口。
 */
public interface VotingCriteriaRepository extends JpaRepository<VotingCriteria, UUID> {
	/**
	 * 读取活动保存的全部指标，包含可能保留的历史项。
	 *
	 * @param hackathonId 活动 ID
	 * @return 按显示顺序排列的评分指标
	 */
	List<VotingCriteria> findAllByHackathonIdOrderByDisplayOrder(UUID hackathonId);

	/**
	 * 计算活动指标的配置权重总和，用于通用指标编辑校验。
	 *
	 * @param hackathonId 活动 ID
	 * @return 总权重，无记录时为 0
	 */
	@Query("SELECT COALESCE(SUM(v.weight), 0) FROM VotingCriteria v WHERE v.hackathonId = :hackathonId")
	int sumWeightsByHackathonId(UUID hackathonId);
}
