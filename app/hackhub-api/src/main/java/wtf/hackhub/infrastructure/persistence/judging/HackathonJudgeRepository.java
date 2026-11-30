package wtf.hackhub.infrastructure.persistence.judging;

import org.springframework.data.jpa.repository.JpaRepository;
import wtf.hackhub.domain.HackathonJudge;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 持久化活动中手动分配的评委关系。
 */
public interface HackathonJudgeRepository extends JpaRepository<HackathonJudge, UUID> {
	/**
	 * 读取某活动的手动评委分配。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动的手动评委列表
	 */
	List<HackathonJudge> findAllByHackathonId(UUID hackathonId);
	/**
	 * 读取指定账号接受的全部评委分配。
	 *
	 * @param userId 当前用户的账号 ID
	 * @return 该账号的活动评委分配列表
	 */
	List<HackathonJudge> findAllByUserId(UUID userId);
	/**
	 * 查找活动和账号之间已存在的评委分配。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 评委账号 ID
	 * @return 已存在的分配记录，否则为空
	 */
	Optional<HackathonJudge> findByHackathonIdAndUserId(UUID hackathonId, UUID userId);
	/**
	 * 检查账号是否为目标活动的手动评委。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 评委账号 ID
	 * @return 已分配时为 true
	 */
	boolean existsByHackathonIdAndUserId(UUID hackathonId, UUID userId);
	/**
	 * 撤销账号在指定活动下的手动评委分配。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 评委账号 ID
	 */
	void deleteByHackathonIdAndUserId(UUID hackathonId, UUID userId);
}
