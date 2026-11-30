package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import wtf.hackhub.domain.IdeaScore;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 通用评分的持久化接口，同时为活动排名提供兼容的通用汇总。
 */
public interface IdeaScoreRepository extends JpaRepository<IdeaScore, UUID> {
	/**
	 * 定位同一用户对同一提名和指标的通用评分。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 评分用户账号 ID
	 * @param criteriaId 评分指标 ID
	 * @return 当前通用评分记录，否则为空
	 */
	Optional<IdeaScore> findByIdeaIdAndUserIdAndCriteriaId(UUID ideaId, UUID userId, UUID criteriaId);
	/**
	 * 查询给定提名的所有通用指标分数。
	 *
	 * @param ideaId 提名 ID
	 * @return 通用评分明细列表
	 */
	List<IdeaScore> findAllByIdeaId(UUID ideaId);

	/**
	 * 先求各指标的平均分，再应用活动配置权重并求和。
	 *
	 * @param ideaId 提名 ID
	 * @param hackathonId 活动 ID
	 * @return 提名的通用加权分，无评分时为 0
	 */
	@Query("""
			SELECT COALESCE(SUM(
			    (SELECT AVG(CAST(s2.score AS double)) FROM IdeaScore s2
			     WHERE s2.ideaId = :ideaId AND s2.criteriaId = vc.id)
			    * vc.weight / 100.0
			), 0)
			FROM VotingCriteria vc
			WHERE vc.hackathonId = :hackathonId
			""")
	BigDecimal calculateWeightedScore(UUID ideaId, UUID hackathonId);

	/**
	 * 统计通用评分明细涉及的唯一评分账号。
	 *
	 * @param ideaId 提名 ID
	 * @return 该提名的通用评分人数
	 */
	@Query("SELECT COUNT(DISTINCT s.userId) FROM IdeaScore s WHERE s.ideaId = :ideaId")
	int countDistinctVoters(UUID ideaId);

	interface CommunitySummary {
		/**
		 * 读取通用评分投影关联的提名。
		 *
		 * @return 提名 ID
		 */
		UUID getIdeaId();
		/**
		 * 读取投影中参与通用评分的去重人数。
		 *
		 * @return 通用评分人数
		 */
		int getVoterCount();
		/**
		 * 读取按指标加权的通用评分。
		 *
		 * @return 通用评分汇总值
		 */
		BigDecimal getWeightedScore();
	}

	/**
	 * 用一次 SQL 按活动批量汇总通用加权分和评分人数。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动内按提名聚合的通用分和人数投影
	 */
	@Query(value = """
			WITH scores AS (
			    SELECT s.* FROM idea_scores s
			    JOIN ideas i ON i.id = s.idea_id
			    WHERE i.hackathon_id = :hackathonId
			), voters AS (
			    SELECT idea_id, COUNT(DISTINCT user_id) AS voter_count FROM scores GROUP BY idea_id
			), averages AS (
			    SELECT idea_id, criteria_id, AVG(CAST(score AS double precision)) AS average_score
			    FROM scores GROUP BY idea_id, criteria_id
			), weighted AS (
			    SELECT a.idea_id, SUM(a.average_score * vc.weight / 100.0) AS weighted_score
			    FROM averages a JOIN voting_criteria vc ON vc.id = a.criteria_id
			    WHERE vc.hackathon_id = :hackathonId GROUP BY a.idea_id
			)
			SELECT i.id AS "ideaId", COALESCE(v.voter_count, 0) AS "voterCount",
			       COALESCE(w.weighted_score, 0) AS "weightedScore"
			FROM ideas i LEFT JOIN voters v ON v.idea_id = i.id LEFT JOIN weighted w ON w.idea_id = i.id
			WHERE i.hackathon_id = :hackathonId
			""", nativeQuery = true)
	List<CommunitySummary> summarizeByHackathon(UUID hackathonId);

}
