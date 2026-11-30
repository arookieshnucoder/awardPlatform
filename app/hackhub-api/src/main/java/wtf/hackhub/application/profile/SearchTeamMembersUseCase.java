package wtf.hackhub.application.profile;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import wtf.hackhub.application.idea.NominationApprovalDirectory;

import java.io.IOException;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * 从独立的核心团队成员目录为 Team 提名提供候选人。
 */
@Service
public class SearchTeamMembersUseCase {

	private final List<IndexedMember> members;
	private final Map<String, Long> nameCounts;

	/**
	 * 加载核心成员 JSON 目录，建立姓名搜索和重名显示需要的索引。
	 *
	 * @param mapper 读取或写入 JSON 的映射器
	 * @throws IOException 目录资源无法读取或解析时
	 */
	public SearchTeamMembersUseCase(ObjectMapper mapper) throws IOException {
		try (var input = new ClassPathResource("team-member-directory.json").getInputStream()) {
			List<Member> source = mapper.readValue(input, new TypeReference<List<Member>>() {
			});
			members = source.stream()
					.map(member -> new IndexedMember(member, normalize(member.name()), normalize(member.fullName())))
					.toList();
			nameCounts = source.stream().collect(Collectors.groupingBy(
					member -> NominationApprovalDirectory.memberNameKey(member.name()), Collectors.counting()));
		}
	}

	/**
	 * 按中英文姓名分词查找员工并为重名结果补充部门。
	 *
	 * @param query 姓名搜索文本，可为空
	 * @return 最多 20 条已排序的候选记录
	 * @throws IllegalArgumentException 搜索文本超过长度限制时
	 */
	public List<Match> execute(String query) {
		String raw = query == null ? "" : query.strip();
		if (raw.length() > 200)
			throw new IllegalArgumentException("Search query must not exceed 200 characters.");
		String normalized = normalize(raw.replaceFirst("^@", ""));
		// 中文姓氏可用单字查询；英文仍至少两字符，避免空输入或标点枚举名册。
		if (normalized.replace(" ", "").length() < 2 && normalized.codePoints()
				.noneMatch(codePoint -> Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.HAN)) {
			return List.of();
		}
		var tokens = normalized.split(" ");
		// 按词匹配中英文姓名，允许姓与名调换顺序；目录独立于登录账户和审批名册。
		return members.stream()
				.filter(member -> Arrays.stream(tokens).allMatch(
						token -> member.fullName().contains(token) || member.name().replace(" ", "").contains(token)))
				.sorted(Comparator.comparingInt((IndexedMember member) -> member.name().equals(normalized) ? 0 : 1)
						.thenComparing(IndexedMember::name).thenComparing(member -> member.source().id()))
				.limit(20).map(member -> {
					var source = member.source();
					long count = nameCounts.getOrDefault(NominationApprovalDirectory.memberNameKey(source.name()), 0L);
					String selectionLabel = count > 1 ? source.name() + " (" + source.orgUnit() + ")" : null;
					return new Match(source.id(), source.name(), source.orgUnit(), selectionLabel);
				}).toList();
	}

	/**
	 * 将目录姓名或搜索词规范化，便于逐词比较。
	 *
	 * @param value 待规范化的原始字符串
	 * @return 用于搜索的规范化文本
	 */
	private static String normalize(String value) {
		return Normalizer.normalize(value, Normalizer.Form.NFKD).replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT)
				.replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
	}

	/**
	 * 返回给核心团队成员选择器的一条结果。
	 *
	 * @param id 核心成员目录记录 ID
	 * @param name 员工姓名
	 * @param orgUnit 员工所属的组织单元
	 * @param selectionLabel 重名时附加部门的候选项标签
	 */
	@JsonInclude(JsonInclude.Include.NON_NULL)
	public record Match(UUID id, String name, String orgUnit, String selectionLabel) {
	}
	private record Member(UUID id, String name, String fullName, String orgUnit) {
	}
	private record IndexedMember(Member source, String name, String fullName) {
	}
}
