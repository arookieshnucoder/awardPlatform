package wtf.hackhub.presentation.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 向登录页提供企业 SSO 入口配置。
 */
@RestController
public class SsoController {

	private final boolean enabled;

	public SsoController(@Value("${app.sso.enabled:false}") boolean enabled) {
		this.enabled = enabled;
	}

	/**
	 * 查询当前部署是否启用企业 SSO。
	 *
	 * @return 供登录页决定是否展示 SSO 按钮的响应
	 */
	@GetMapping("/api/v1/auth/sso")
	public ResponseEntity<Options> options() {
		return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Options(enabled));
	}

	/**
	 * 登录页使用的 SSO 功能开关。
	 *
	 * @param enabled 后端是否启用 SSO
	 */
	public record Options(boolean enabled) {
	}
}
