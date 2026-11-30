package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import wtf.hackhub.domain.Idea;

import java.util.List;
import java.util.UUID;

/**
 * 提名持久化接口。用不同查询分别服务公开展示、管理员管理、本人提名和 HoD 审批。
 */
public interface IdeaRepository extends JpaRepository<Idea, UUID> {
	/**
	 * 从活动中分页查询已通过审批或无审批状态的兼容记录。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @return 按创建时间倒序的活动提名分页
	 */
	@Query("select i from Idea i where i.hackathonId = :hackathonId and (i.approvalStatus is null or i.approvalStatus = 'approved') order by i.createdAt desc")
	Page<Idea> findByHackathonIdOrderByCreatedAtDesc(UUID hackathonId, Pageable pageable);
	/**
	 * 查询包含所有审批状态的活动提名，供管理员管理。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @return 按创建时间和 ID 倒序的提名分页
	 */
	Page<Idea> findByHackathonIdOrderByCreatedAtDescIdDesc(UUID hackathonId, Pageable pageable);
	/**
	 * 查询活动下通过审批发布条件的提名，并排除给定通用状态。
	 *
	 * @param hackathonId 活动 ID
	 * @param status 要排除的通用状态，公开列表传入草稿状态
	 * @param pageable 分页参数
	 * @return 可展示的提名分页
	 */
	@Query("select i from Idea i where i.hackathonId = :hackathonId and i.status <> :status and (i.approvalStatus is null or i.approvalStatus = 'approved') order by i.createdAt desc")
	Page<Idea> findByHackathonIdAndStatusNotOrderByCreatedAtDesc(UUID hackathonId, Idea.Status status,
			Pageable pageable);
	/**
	 * 查询活动下已通过审批或无审批状态的兼容记录，供评分等批处理使用。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动提名列表
	 */
	@Query("select i from Idea i where i.hackathonId = :hackathonId and (i.approvalStatus is null or i.approvalStatus = 'approved')")
	List<Idea> findAllByHackathonId(UUID hackathonId);

	/**
	 * 查询某个账号提交的提名，保留审批和换赛道历史。
	 *
	 * @param createdBy 要查询的提交人账号 ID
	 * @return 按创建时间倒序的本人提名
	 */
	List<Idea> findByCreatedByOrderByCreatedAtDesc(UUID createdBy);
	/**
	 * 查询单个账号在同一活动下提交的全部提名。
	 *
	 * @param createdBy 提交人的账号 ID
	 * @param hackathonId 活动 ID
	 * @return 供业务层计算当前提名名额的候选列表
	 */
	List<Idea> findByCreatedByAndHackathonId(UUID createdBy, UUID hackathonId);
	/**
	 * 根据 HoD 匹配键读取分配给指定审批人的提名。
	 *
	 * @param approvalHeadKeys 审批目录中的 HoD 匹配键集合
	 * @return 按创建时间倒序的审批候选记录
	 */
	List<Idea> findByApprovalHeadKeyInOrderByCreatedAtDesc(List<String> approvalHeadKeys);
	/**
	 * 读取进入过 HoD 审批流程的全部记录。
	 *
	 * @return 供管理员审批页使用的记录列表
	 */
	List<Idea> findByApprovalStatusIsNotNullOrderByCreatedAtDesc();

	/**
	 * 读取全量提名 ID，供清理前统一锁定。
	 *
	 * @return 所有提名 ID
	 */
	@Query("select i.id from Idea i")
	List<UUID> findAllIds();

	/**
	 * 执行全量提名删除。调用方负责管理员校验及事务锁。
	 *
	 * @return 被删除的提名条数
	 */
	@Modifying
	@Query("delete from Idea")
	int deleteEveryNomination();

	/**
	 * 通过 JSON 中保存的 storageKey 查出引用该文件的提名。
	 *
	 * @param key 对象存储键
	 * @return 与对象存储附件关联的提名
	 */
	@Query(value = "select i.* from ideas i where exists (select 1 from jsonb_array_elements("
			+ "case when jsonb_typeof(i.project_attachments) = 'array' then i.project_attachments else '[]'::jsonb end) a "
			+ "where a->>'storageKey' = :key)", nativeQuery = true)
	List<Idea> findByAttachmentKey(@Param("key") String key);
}
