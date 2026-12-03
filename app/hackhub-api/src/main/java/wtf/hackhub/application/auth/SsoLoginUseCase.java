package wtf.hackhub.application.auth;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;

import java.util.UUID;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 通过企业 SSO 的租户及对象 ID 绑定平台账号，为 BD 审批目录保留已验证邮箱。
 */
@Service
@ConditionalOnProperty(name = "app.sso.enabled", havingValue = "true")
public class SsoLoginUseCase {
	private static final Pattern NAME_DEPARTMENT = Pattern.compile("\\(([^()]+)\\)\\s*$");

	private final JdbcTemplate jdbc;
	private final ProfileRepository profiles;
	private final LoginUseCase login;

	public SsoLoginUseCase(JdbcTemplate jdbc, ProfileRepository profiles, LoginUseCase login) {
		this.jdbc = jdbc;
		this.profiles = profiles;
		this.login = login;
	}

	/**
	 * 处理不附带部门字段的已认证 SSO 身份。
	 *
	 * @param tenantId 企业 SSO 租户 ID
	 * @param objectId 企业租户内稳定的账号对象 ID
	 * @param email 企业 SSO 返回的邮箱
	 * @param name 显示名称
	 * @return 平台登录会话的令牌对
	 */
	@Transactional
	public LoginUseCase.TokenPair execute(UUID tenantId, UUID objectId, String email, String name) {
		return execute(tenantId, objectId, email, name, null);
	}

	/**
	 * 按租户和对象 ID 查找账号。已绑定账号同步目录属性，首次使用时创建账号和绑定。
	 *
	 * @param tenantId 企业 SSO 租户 ID
	 * @param objectId 企业租户内稳定的账号对象 ID
	 * @param email 企业 SSO 返回的邮箱
	 * @param name 企业 SSO 返回的姓名
	 * @param department 企业 SSO 返回的部门，可为空
	 * @return 平台登录会话的令牌对
	 * @throws OAuth2AuthenticationException SSO 资料无效或邮箱对应的账号尚未完成绑定时
	 */
	@Transactional
	public LoginUseCase.TokenPair execute(UUID tenantId, UUID objectId, String email, String name, String department) {
		return execute(tenantId, objectId, email, name, department, null);
	}

	@Transactional
	public LoginUseCase.TokenPair execute(UUID tenantId, UUID objectId, String email, String name, String department,
			String preferredUsername) {
		String nt = verifiedNt(preferredUsername);
		String awardDepartment = awardDepartment(name, department);
		var matches = jdbc.query("SELECT profile_id FROM sso_identities WHERE tenant_id = ? AND object_id = ?",
				(rs, row) -> rs.getObject("profile_id", UUID.class), tenantId, objectId);
		if (matches.size() == 1) {
			var profile = profiles.findById(matches.get(0)).orElseThrow(SsoLoginUseCase::notLinked);
			profile.syncSsoDepartment(department);
			jdbc.update("UPDATE sso_identities SET verified_email = ?, nt = ?, award_department = ? WHERE tenant_id = ? AND object_id = ?",
					verifiedEmail(email), nt, awardDepartment, tenantId, objectId);
			return login.issueForAuthenticatedProfile(profile);
		}
		if (email == null || email.length() > 255 || !email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+") || name == null
				|| name.isBlank() || name.length() > 255) {
			throw new OAuth2AuthenticationException(new OAuth2Error("profile_incomplete"));
		}
		String normalizedEmail = email.toLowerCase(Locale.ROOT);
		// A signed email claim must never transfer ownership of an existing local
		// account.
		if (profiles.existsByEmailIgnoreCase(normalizedEmail)) {
			throw notLinked();
		}
		var newProfile = new Profile(normalizedEmail, name, null);
		newProfile.syncSsoDepartment(department);
		var profile = profiles.saveAndFlush(newProfile);
		jdbc.update("""
				INSERT INTO sso_identities (tenant_id, object_id, profile_id, verified_email, nt, award_department)
				VALUES (?, ?, ?, ?, ?, ?)
				""", tenantId, objectId, profile.getId(), verifiedEmail(email), nt, awardDepartment);
		return login.issueForAuthenticatedProfile(profile);
	}

	/**
	 * 校验并规范化 SSO 邮箱，供员工身份匹配。
	 *
	 * @param email 企业 SSO 返回的邮箱
	 * @return 小写的合法邮箱，输入未通过校验时为空
	 */
	private static String verifiedEmail(String email) {
		return email != null && email.length() <= 255 && email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")
				? email.toLowerCase(Locale.ROOT) : null;
	}

	private static String verifiedNt(String preferredUsername) {
		if (verifiedEmail(preferredUsername) == null) return null;
		String localPart = preferredUsername.substring(0, preferredUsername.indexOf('@')).toLowerCase(Locale.ROOT);
		return localPart.matches("[a-z0-9._-]{1,64}") ? localPart : null;
	}

	private static String awardDepartment(String name, String department) {
		if (name != null) {
			var matcher = NAME_DEPARTMENT.matcher(name);
			if (matcher.find()) {
				String org = matcher.group(1).strip();
				if (!org.isEmpty() && org.length() <= 255) return org;
			}
		}
		return department != null && !department.isBlank() && department.strip().length() <= 255 ? department.strip() : null;
	}

	private static OAuth2AuthenticationException notLinked() {
		return new OAuth2AuthenticationException(new OAuth2Error("account_not_linked"));
	}
}
