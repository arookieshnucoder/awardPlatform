package wtf.hackhub.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * 活动支持的评分指标，对应 voting_criteria。
 */
@Entity
@Table(name = "voting_criteria", uniqueConstraints = @UniqueConstraint(columnNames = {"hackathon_id", "name"}))
public class VotingCriteria {

	@Id
	@GeneratedValue(strategy = GenerationType.UUID)
	private UUID id;

	@Column(name = "hackathon_id", nullable = false)
	private UUID hackathonId;

	@Column(nullable = false)
	private String name;

	@Column(columnDefinition = "text")
	private String description;

	@Column(nullable = false)
	private int weight;

	@Column(name = "display_order", nullable = false)
	private int displayOrder;

	@Column(name = "created_at", nullable = false, updatable = false)
	private Instant createdAt = Instant.now();

	@Column(name = "updated_at", nullable = false)
	private Instant updatedAt = Instant.now();

	protected VotingCriteria() {
	}

	/**
	 * 创建一项活动评分指标。
	 *
	 * @param hackathonId 活动 ID
	 * @param name 显示名称
	 * @param description 评分指标说明
	 * @param weight 指标配置权重百分比
	 * @param displayOrder 指标显示顺序
	 */
	public VotingCriteria(UUID hackathonId, String name, String description, int weight, int displayOrder) {
		this.hackathonId = hackathonId;
		this.name = name;
		this.description = description;
		this.weight = weight;
		this.displayOrder = displayOrder;
	}

	@PreUpdate
	void onUpdate() {
		this.updatedAt = Instant.now();
	}

	/**
	 * 读取评分表单和评分记录引用的标识。
	 *
	 * @return 评分指标 ID
	 */
	public UUID getId() {
		return id;
	}
	/**
	 * 读取指标归属的活动。
	 *
	 * @return 活动 ID
	 */
	public UUID getHackathonId() {
		return hackathonId;
	}
	/**
	 * 读取指标名称。
	 *
	 * @return 指标名称或 BD 评分槽位名
	 */
	public String getName() {
		return name;
	}
	/**
	 * 读取指标说明。
	 *
	 * @return 评分指标的说明文本
	 */
	public String getDescription() {
		return description;
	}
	/**
	 * 读取数据库配置的权重。
	 *
	 * @return 权重百分比，BD 官方槽位会在业务层按赛道换算
	 */
	public int getWeight() {
		return weight;
	}
	/**
	 * 读取指标显示顺序。
	 *
	 * @return 排序位置
	 */
	public int getDisplayOrder() {
		return displayOrder;
	}
}
