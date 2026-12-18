package wtf.hackhub.application.idea;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Matches the supplied employee roster against claims saved only during
 * verified SSO login.
 * 将 SSO 已验证身份映射到 BD 员工审批名册，解析员工归属和 HoD 的审批或评分资格。
 */
@Service
public class NominationApprovalDirectory {
	private static final String VINOD_VERIFIED_EMAIL = "vinod.a@in.bosch.com";
	// The deployed roster and existing nominations use this key for Vinod.
	private static final String VINOD_APPROVAL_KEY = "vio2kor@bosch.com";

	/** The verified SSO address bound to this workbook reviewer; never infer a domain from an NT account. */
	public static String verifiedAddressForRosterKey(String key) {
		return VINOD_APPROVAL_KEY.equals(key) ? VINOD_VERIFIED_EMAIL : key;
	}

	/**
	 * 审批目录中一条员工和对应 HoD 的配置记录。
	 *
	 * @param email 员工在审批目录中的邮箱
	 * @param nt 员工的企业账号标识
	 * @param name 显示名称
	 * @param orgUnit 员工所属的组织单元
	 * @param nominatingHead 分配的 HoD 显示名
	 * @param hodNt HoD 的企业账号标识
	 * @param hodEmail HoD 在审批目录中的邮箱
	 * @param allowSelfApproval 名单是否明确允许这位员工提交后自行审批
	 */
	public record Employee(String email, String nt, String name, String orgUnit, String nominatingHead, String hodNt,
			String hodEmail, boolean allowSelfApproval) {
	}
	private final JdbcTemplate jdbc;
	private final List<Employee> employees;
	/**
	 * 加载运行时的员工审批目录，以用于后续身份匹配。
	 *
	 * @param jdbc 执行持久化 SQL 的 JDBC 模板
	 * @param mapper 读取或写入 JSON 的映射器
	 * @throws IOException 目录资源无法读取或解析时
	 */
	public NominationApprovalDirectory(JdbcTemplate jdbc, ObjectMapper mapper) throws IOException {
		this.jdbc = jdbc;
		try (var input = new ClassPathResource("nomination-roster.json").getInputStream()) {
			employees = mapper.readValue(input, new TypeReference<List<Employee>>() {
			});
		}
	}
	/**
	 * 按平台账号查询 SSO 已验证邮箱，并要求结果唯一。
	 *
	 * @param profileId 平台账号 ID
	 * @return 唯一邮箱的规范化值，否则为空
	 */
	public Optional<String> verifiedEmail(UUID profileId) {
		var matches = jdbc.query(
				"SELECT DISTINCT lower(verified_email) FROM sso_identities WHERE profile_id = ? AND verified_email IS NOT NULL",
				(rs, row) -> rs.getString(1), profileId);
		return matches.size() == 1 ? Optional.of(matches.get(0)) : Optional.empty();
	}
	/**
	 * 按已验证邮箱查找唯一的员工审批记录。
	 *
	 * @param profileId 平台账号 ID
	 * @return 唯一匹配的员工资料，否则为空
	 */
	public Optional<Employee> employee(UUID profileId) {
		return verifiedEmail(profileId).flatMap(email -> {
			var matches = employees.stream().filter(e -> email.equalsIgnoreCase(e.email())).toList();
			return matches.size() == 1 ? Optional.of(matches.get(0)) : Optional.empty();
		});
	}
	/**
	 * 解析委员会评分使用的 HoD 匹配键，以适配已验证邮箱和目录邮箱的差异。
	 *
	 * @param profileId 平台账号 ID
	 * @return 识别出的 HoD 评分键，否则为空
	 */
	public Optional<String> reviewerKey(UUID profileId) {
		return verifiedEmail(profileId).map(email -> VINOD_VERIFIED_EMAIL.equals(email) ? VINOD_APPROVAL_KEY : email)
				.filter(this::isRosterHead);
	}

	/** Temporary BD scoring exception. Keep the roster identity intact for nomination and approval. */
	public static boolean isBdScoringSuspended(Optional<String> reviewerKey) {
		return reviewerKey.filter(VINOD_APPROVAL_KEY::equals).isPresent();
	}

	/**
	 * 按提名审批专用的邮箱映射解析 HoD 身份。
	 *
	 * @param profileId 平台账号 ID
	 * @return 识别出的 HoD 审批键，否则为空
	 */
	Optional<String> nominationReviewerKey(UUID profileId) {
		return verifiedEmail(profileId).filter(email -> !VINOD_APPROVAL_KEY.equals(email))
				.map(email -> VINOD_VERIFIED_EMAIL.equals(email) ? VINOD_APPROVAL_KEY : email)
				.filter(this::isRosterHead);
	}
	/**
	 * 检查一个规范化邮箱键是否出现在目录的 HoD 列。
	 *
	 * @param key 用于查找记录的键
	 * @return 匹配到 HoD 时为 true
	 */
	private boolean isRosterHead(String key) {
		return employees.stream().anyMatch(e -> e.hodEmail() != null && key.equalsIgnoreCase(e.hodEmail()));
	}
	/**
	 * 强制取得可用于提交和分配 HoD 的员工记录。
	 *
	 * @param profileId 提交人的账号 ID
	 * @return 通过校验的目录员工
	 * @throws IllegalArgumentException 员工未匹配、HoD 邮箱缺失或不允许自审时
	 */
	public Employee requireEmployee(UUID profileId) {
		var employee = employee(profileId).orElseThrow(() -> new IllegalArgumentException(
				"Sign in with Bosch SSO using an email listed in the employee roster before submitting."));
		if (employee.hodEmail() == null || employee.hodEmail().isBlank())
			throw new IllegalArgumentException(
					"The roster does not provide a verified email for your Nominating HoD. Contact an administrator.");
		if (employee.email().equalsIgnoreCase(employee.hodEmail()) && !employee.allowSelfApproval())
			throw new IllegalArgumentException(
					"Your Nominating HoD cannot approve their own nomination. Contact an administrator.");
		return employee;
	}
	/**
	 * 检查审批目录是否显式允许账号在 HoD 为本人时自审。
	 *
	 * @param profileId 平台账号 ID
	 * @return 允许时为 true
	 */
	public boolean allowsSelfApproval(UUID profileId) {
		return employee(profileId).filter(Employee::allowSelfApproval)
				.filter(e -> e.hodEmail() != null && e.email().equalsIgnoreCase(e.hodEmail())).isPresent();
	}
	/**
	 * 生成写入提名的 HoD 匹配键。
	 *
	 * @param employee 从审批目录取得的员工资料
	 * @return 规范化为小写的 HoD 邮箱
	 */
	public String headKey(Employee employee) {
		return employee.hodEmail().toLowerCase(Locale.ROOT);
	}

	/**
	 * 规范化姓名并按词排序，供目录搜索判断姓名是否重复。
	 *
	 * @param value 待规范化的原始字符串
	 * @return 可比较的姓名键
	 */
	public static String memberNameKey(String value) {
		String normalized = Normalizer.normalize(value, Normalizer.Form.NFKD).replaceAll("\\p{M}+", "").strip()
				.toLowerCase(Locale.ROOT).replaceFirst("^(mr|ms|mrs|dr)[.\\s]+", "");
		return Arrays.stream(normalized.split("[^\\p{L}\\p{N}]+")).filter(token -> !token.isEmpty()).sorted()
				.collect(Collectors.joining(" "));
	}
}
