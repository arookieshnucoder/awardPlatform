package wtf.hackhub.application.judging;

import wtf.hackhub.domain.AwardTrack;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.VotingCriteria;

import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

/**
 * Stable scoring slots; their labels and weights belong to the nomination's track.
 * 集中定义 Digital Pioneer 的三个评分槽位和赛道权重。
 */
public final class DigitalPioneerCriteria {
	private DigitalPioneerCriteria() { }
	public static final String PREFIX = "DPA track criterion ";

	/**
	 * 构造活动使用的三个官方评分指标。
	 *
	 * @param campaignId 活动 ID
	 * @return 尚待保存的指标定义列表
	 */
	public static List<VotingCriteria> template(UUID campaignId) {
		return IntStream.range(0, 3).mapToObj(i -> new VotingCriteria(campaignId, PREFIX + (i + 1),
				"Use the corresponding Individual or Team award-category criterion. Collaboration weights are 30/35/35; Customer Values and Innovation weights are 40/30/30.",
				i == 0 ? 40 : 30, i)).toList();
	}

	/**
	 * 识别是否为 Digital Pioneer 官方模板的一项指标。
	 *
	 * @param criterion 评分指标
	 * @return 名称符合官方模板前缀时为 true
	 */
	public static boolean official(VotingCriteria criterion) {
		return IntStream.rangeClosed(1, 3).anyMatch(i -> (PREFIX + i).equals(criterion.getName()));
	}

	/**
	 * 选出本次活动当前应使用的指标。
	 *
	 * @param criteria 当前活动的评分指标集合
	 * @return 存在官方指标时返回官方项，否则返回通用指标
	 */
	public static List<VotingCriteria> current(List<VotingCriteria> criteria) {
		var slots = criteria.stream().filter(DigitalPioneerCriteria::official)
				.sorted(Comparator.comparing(VotingCriteria::getName)).toList();
		return slots.isEmpty() ? criteria : slots;
	}

	/**
	 * 按赛道和槽位取 BD 权重。普通指标沿用自身配置。
	 *
	 * @param idea 提名实体
	 * @param criterion 评分指标
	 * @return 评分指标的生效权重百分比
	 */
	public static int weight(Idea idea, VotingCriteria criterion) {
		if (!official(criterion)) return criterion.getWeight();
		boolean first = (PREFIX + "1").equals(criterion.getName());
		return "Collaboration to Win".equals(AwardTrack.normalize(idea.getCategory(), idea.getTags()))
				? (first ? 30 : 35) : (first ? 40 : 30);
	}
}
