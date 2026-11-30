package wtf.hackhub.domain;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Canonical award tracks shared by API responses and ballot validation.
 * 将现行赛道名称与旧版类别及标签归一化为统一名称。
 */
public final class AwardTrack {
	private AwardTrack() {
	}
	/**
	 * 解析提名的赛道，供展示、投票分组和评分权重选择使用。
	 *
	 * @param category 提名赛道名称
	 * @param tags 提名标签列表
	 * @return 规范化的赛道名称，识别失败时保留回退结果
	 */
	public static String normalize(String category, List<String> tags) {
		String raw = category == null ? "" : category.trim();
		for (String official : List.of("Customer Values", "Innovation Breakthrough", "Collaboration to Win"))
			if (official.equalsIgnoreCase(raw))
				return official;
		switch (raw) {
			case "AI & Intelligence" :
				return "Innovation Breakthrough";
			case "Digital Transformation" :
				return "Customer Values";
			case "Green & Sustainability" :
				return "Collaboration to Win";
			default :
				break;
		}
		String searchable = (raw + " " + String.join(" ", tags == null ? List.of() : tags)).toLowerCase(Locale.ROOT);
		if (Pattern.compile("collaborat|team|shared|cross.?department|together|silo").matcher(searchable).find())
			return "Collaboration to Win";
		if (Pattern.compile("customer|client|user|experience|service|process|value").matcher(searchable).find())
			return "Customer Values";
		return "Innovation Breakthrough";
	}
}
