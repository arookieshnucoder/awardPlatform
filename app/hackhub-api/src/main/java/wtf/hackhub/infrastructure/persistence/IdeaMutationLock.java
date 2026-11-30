package wtf.hackhub.infrastructure.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * Serializes case identity changes, ballots, and evaluations within their transaction.
 * 统一管理提名、投票及评分在写入过程中使用的 PostgreSQL 事务级锁。
 */
@Component
public class IdeaMutationLock {
	private final JdbcTemplate jdbc;

	public IdeaMutationLock(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/**
	 * 按提名 ID 获取事务级锁。涉及同一提名的写入按此键串行。
	 *
	 * @param ideaId 提名 ID
	 */
	public void acquire(UUID ideaId) {
		// Advisory locks do not require UPDATE access to the case under RLS.
		// All callers acquire the case lock before any voter/profile lock.
		long key = ideaId.getMostSignificantBits() ^ ideaId.getLeastSignificantBits();
		jdbc.query("SELECT pg_advisory_xact_lock(?)", rs -> {}, key);
	}

	/**
	 * 取得创建提名使用的共享事务锁，与全量清理互斥。
	 */
	public void acquireForCreation() {
		jdbc.query("SELECT pg_advisory_xact_lock_shared(73041, 1)", rs -> {});
	}

	/**
	 * 取得全量清理使用的独占事务锁，与新建提名互斥。
	 */
	public void acquireForCleanup() {
		// The two-integer namespace is separate from the per-idea locks.
		jdbc.query("SELECT pg_advisory_xact_lock(73041, 1)", rs -> {});
	}
}
