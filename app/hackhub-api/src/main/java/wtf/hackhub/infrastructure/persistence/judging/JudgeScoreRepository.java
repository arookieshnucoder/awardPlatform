package wtf.hackhub.infrastructure.persistence.judging;

import org.springframework.data.jpa.repository.JpaRepository;
import wtf.hackhub.domain.JudgeScore;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 持久化委员会逐指标评分，供评分明细、重提保护检查和排名汇总使用。
 */
public interface JudgeScoreRepository extends JpaRepository<JudgeScore, UUID> {
	/**
	 * 读取指定评委在活动中的评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param judgeId 评委账号 ID
	 * @return 评委逐指标评分记录
	 */
	List<JudgeScore> findAllByHackathonIdAndJudgeId(UUID hackathonId, UUID judgeId);
	/**
	 * 读取活动全部委员会评分。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动的评分明细
	 */
	List<JudgeScore> findAllByHackathonId(UUID hackathonId);
	/**
	 * 读取一条提名的全部委员会评分。
	 *
	 * @param ideaId 提名 ID
	 * @return 提名的委员会评分明细
	 */
	List<JudgeScore> findAllByIdeaId(UUID ideaId);
	/**
	 * 按提名、评委和指标定位已有评分。
	 *
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 评分指标 ID
	 * @return 存在的逐指标评分记录，否则为空
	 */
	Optional<JudgeScore> findByIdeaIdAndJudgeIdAndCriterionId(UUID ideaId, UUID judgeId, UUID criterionId);
	/**
	 * 删除指定提名、评委和指标下的评分。
	 *
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 评分指标 ID
	 */
	void deleteByIdeaIdAndJudgeIdAndCriterionId(UUID ideaId, UUID judgeId, UUID criterionId);
}
