package wtf.hackhub.application.idea;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.VotingCriteria;
import wtf.hackhub.infrastructure.persistence.idea.VotingCriteriaRepository;

import java.util.List;
import java.util.UUID;

/**
 * 读取及维护活动评分指标，并为 BD 活动应用 Digital Pioneer 评分模板。
 */
@Service
public class ManageVotingCriteriaUseCase {

	private final VotingCriteriaRepository criteriaRepository;
	private final org.springframework.jdbc.core.JdbcTemplate jdbc;

	public ManageVotingCriteriaUseCase(VotingCriteriaRepository criteriaRepository,
			org.springframework.jdbc.core.JdbcTemplate jdbc) {
		this.jdbc = jdbc;
		this.criteriaRepository = criteriaRepository;
	}

	/**
	 * 查询活动当前生效的评分指标。
	 *
	 * @param hackathonId 活动 ID
	 * @return 按顺序排列的指标，在存在 BD 模板时返回对应模板项
	 */
	@Transactional(readOnly = true)
	public List<VotingCriteria> listForHackathon(UUID hackathonId) {
		return wtf.hackhub.application.judging.DigitalPioneerCriteria.current(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(hackathonId));
	}

	/**
	 * 在验证累计权重后为活动添加一个指标。
	 *
	 * @param hackathonId 活动 ID
	 * @param name 显示名称
	 * @param description 指标说明
	 * @param weight 指标配置权重百分比
	 * @param displayOrder 指标显示顺序
	 * @return 保存的评分指标
	 */
	@Transactional
	@PreAuthorize("hasRole('ADMIN') or @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication)")
	public VotingCriteria create(UUID hackathonId, String name, String description, int weight, int displayOrder) {
		lockCampaign(hackathonId);
		validateWeight(hackathonId, weight, null);
		return criteriaRepository.save(new VotingCriteria(hackathonId, name, description, weight, displayOrder));
	}

	/**
	 * 锁定活动后按指标 ID 删除配置。
	 *
	 * @param hackathonId 活动 ID
	 * @param criteriaId 评分指标 ID
	 */
	@Transactional
	@PreAuthorize("hasRole('ADMIN') or @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication)")
	public void delete(UUID hackathonId, UUID criteriaId) {
		lockCampaign(hackathonId);
		criteriaRepository.deleteById(criteriaId);
	}

	/**
	 * 更新指标前对数据库中的活动记录加事务锁。
	 *
	 * @param id 需要锁定的活动 ID
	 */
	private void lockCampaign(UUID id) {
		jdbc.query("SELECT id FROM hackathons WHERE id=? FOR UPDATE", rs -> {
		}, id);
	}

	/**
	 * 补齐官方的三个指标槽位并设置活动为委员会评分模式，原有历史指标和评分保留。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动当前生效的模板指标
	 */
	@Transactional
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	public List<VotingCriteria> applyAwardTemplate(UUID hackathonId) {
		lockCampaign(hackathonId);
		if (jdbc.queryForObject("SELECT count(*) FROM hackathons WHERE id=?", Integer.class, hackathonId) == 0)
			throw new org.springframework.web.server.ResponseStatusException(
					org.springframework.http.HttpStatus.NOT_FOUND);
		// Row locks also serialize score inserts referencing the old criteria through
		// their FK.
		jdbc.query("SELECT id FROM voting_criteria WHERE hackathon_id=? ORDER BY id FOR UPDATE", rs -> {
		}, hackathonId);
		var current = criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(hackathonId);
		// Keep historical criteria and scores; new track scores use distinct stable slots.
		var template = wtf.hackhub.application.judging.DigitalPioneerCriteria.template(hackathonId);
		var missing = template.stream().filter(slot -> current.stream()
				.noneMatch(c -> c.getName().equals(slot.getName()))).toList();
		criteriaRepository.saveAll(missing);

		jdbc.update("UPDATE hackathons SET judging_mode='panel', panel_weight=100 WHERE id=?", hackathonId);
		return wtf.hackhub.application.judging.DigitalPioneerCriteria.current(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(hackathonId));
	}

	/**
	 * Validates that adding/updating a criteria with the given weight won't push
	 * the total over 100 for the hackathon. excludeId is the criteria being updated
	 * (null for new).
	 * 检查调整后通用指标的权重总和是否超过百分之百。
	 *
	 * @param hackathonId 活动 ID
	 * @param newWeight 计划新增或修改的指标权重百分比
	 * @param excludeId 被替换的指标 ID，为空时表示新增
	 * @throws WeightExceedsLimitException 权重总和超过上限时
	 */
	private void validateWeight(UUID hackathonId, int newWeight, UUID excludeId) {
		int existing = criteriaRepository.sumWeightsByHackathonId(hackathonId);
		// If updating, subtract the existing weight of the criteria being replaced
		if (excludeId != null) {
			existing -= criteriaRepository.findById(excludeId).map(VotingCriteria::getWeight).orElse(0);
		}
		if (existing + newWeight > 100) {
			throw new WeightExceedsLimitException(existing, newWeight);
		}
	}

	public static class WeightExceedsLimitException extends RuntimeException {
		public WeightExceedsLimitException(int current, int adding) {
			super("Total weight would exceed 100: current=" + current + ", adding=" + adding);
		}
	}
}
