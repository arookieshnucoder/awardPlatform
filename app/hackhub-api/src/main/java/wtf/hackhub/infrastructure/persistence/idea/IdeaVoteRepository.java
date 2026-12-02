package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import wtf.hackhub.domain.IdeaVote;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 员工选票的持久化接口，对应 idea_votes 表。
 */
public interface IdeaVoteRepository extends JpaRepository<IdeaVote, UUID> {
	/**
	 * 按提名和投票人定位一票。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 投票人账号 ID
	 * @return 已存在的选票，否则为空
	 */
	Optional<IdeaVote> findByIdeaIdAndUserId(UUID ideaId, UUID userId);
	/**
	 * 判断投票人是否已给指定提名投票。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 投票人账号 ID
	 * @return 存在该票时为 true
	 */
	boolean existsByIdeaIdAndUserId(UUID ideaId, UUID userId);
	/**
	 * 统计一条提名现有的选票数量。
	 *
	 * @param ideaId 提名 ID
	 * @return 该提名的员工总票数
	 */
	long countByIdeaId(UUID ideaId);

	/**
	 * 批量读取当前用户在给定提名集合内的投票。
	 *
	 * @param userId 当前用户的账号 ID
	 * @param ideaIds 待处理的提名 ID 集合
	 * @return 用户已投票的提名 ID 列表
	 */
	@Query("SELECT v.ideaId FROM IdeaVote v WHERE v.userId = :userId AND v.ideaId IN :ideaIds")
	List<UUID> findVotedIdeaIds(UUID userId, List<UUID> ideaIds);

	@Query(value = "SELECT DISTINCT i.hackathon_id FROM idea_votes v JOIN ideas i ON i.id=v.idea_id WHERE v.user_id=:userId LIMIT 2", nativeQuery = true)
	List<UUID> findBallotCampaignIds(UUID userId);

	/**
	 * 查询用户在活动中的选票，供赛道配额计算使用。
	 *
	 * @param userId 当前用户的账号 ID
	 * @param hackathonId 活动 ID
	 * @return 用户在该活动的投票记录
	 */
	@Query(value = """
			SELECT v.* FROM idea_votes v
			JOIN ideas i ON i.id = v.idea_id
			WHERE v.user_id = :userId AND i.hackathon_id = :hackathonId
			""", nativeQuery = true)
	List<IdeaVote> findAllByUserIdAndHackathonId(UUID userId, UUID hackathonId);
}
