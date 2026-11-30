package wtf.hackhub.infrastructure.persistence.idea;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 读写 nomination_draft_state 的服务端草稿批次。草稿正文存于客户端。
 */
@Repository
public class NominationDraftGeneration {
	private final JdbcTemplate jdbc;

	public NominationDraftGeneration(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/**
	 * 读取当前草稿批次。
	 *
	 * @return 服务端生效的批次值
	 */
	public int current() {
		return jdbc.queryForObject("SELECT generation FROM nomination_draft_state WHERE singleton", Integer.class);
	}

	/**
	 * 在全量清理事务中原子递增草稿批次。
	 *
	 * @return 递增后的批次值
	 */
	public int advance() {
		return jdbc.queryForObject(
				"UPDATE nomination_draft_state SET generation = generation + 1 WHERE singleton RETURNING generation",
				Integer.class);
	}
}
