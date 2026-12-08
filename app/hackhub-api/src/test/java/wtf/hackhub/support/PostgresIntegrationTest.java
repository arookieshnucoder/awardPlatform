package wtf.hackhub.support;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;

import java.util.UUID;

/**
 * Base class for integration tests that need a real PostgreSQL database. Single
 * container shared across all subclasses (reuse=true in Testcontainers). Each
 * test method gets a clean slate via truncate in @BeforeEach.
 *
 * Activates the "integrationtest" profile which loads
 * application-integrationtest.yml — contains real RSA keys for JwtProvider.
 */
@Tag("integration")
@SpringBootTest
@ActiveProfiles("integrationtest")
public abstract class PostgresIntegrationTest {

	static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
			.withDatabaseName("hackhub_test").withUsername("hackhub").withPassword("hackhub");

	static {
		// Keep one database alive for the shared Spring context. A JUnit-managed
		// inherited @Container is stopped after each concrete test class, leaving
		// the reused DataSource pointing at a closed container.
		POSTGRES.start();
	}

	@DynamicPropertySource
	static void configureDataSource(DynamicPropertyRegistry registry) {
		registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
		registry.add("spring.datasource.username", POSTGRES::getUsername);
		registry.add("spring.datasource.password", POSTGRES::getPassword);
	}

	@Autowired
	protected JdbcTemplate jdbc;

	@BeforeEach
	void truncateTables() {
		jdbc.execute("""
				TRUNCATE TABLE
				    idea_scores, idea_votes, comments, ideas,
				    voting_criteria, chat_messages, notifications,
				    team_members, teams,
				    hackathons, organization_members, organizations,
				    refresh_tokens, profiles, award_event_creators
				RESTART IDENTITY CASCADE
				""");
	}

	protected void grantAwardCreation(UUID profileId) {
		jdbc.update("""
				INSERT INTO sso_identities(tenant_id,object_id,profile_id,verified_email)
				SELECT gen_random_uuid(),gen_random_uuid(),id,lower(email) FROM profiles WHERE id=?
				""", profileId);
		jdbc.update("INSERT INTO award_event_creators(email) SELECT lower(email) FROM profiles WHERE id=?", profileId);
	}

	protected void bindDigitalPioneerCampaign(UUID campaign) {
		jdbc.update("""
				WITH entry AS (
				    INSERT INTO award_events(id,slug,entry_type,current_version,legacy_hackathon_id)
				    VALUES(gen_random_uuid(),'bdcn-digital-pioneer-2026','legacy',1,?)
				    ON CONFLICT (slug) DO UPDATE SET legacy_hackathon_id=EXCLUDED.legacy_hackathon_id
				    RETURNING id,current_version
				)
				INSERT INTO award_event_versions(event_id,version,definition)
				SELECT id,current_version,'{}'::jsonb FROM entry ON CONFLICT DO NOTHING
				""", campaign);
	}

	/** Inserts a profile with a dummy bcrypt hash. Convenience for test setup. */
	protected String insertProfile(String email, String name, String role) {
		return jdbc.queryForObject(
				"INSERT INTO profiles (email, name, password_hash, role) VALUES (?,?,?,?) RETURNING id::text",
				String.class, email, name, "$2a$12$testhashedpassword", role);
	}

	/** Inserts a profile with a real bcrypt hash for password 'Test1234!'. */
	protected String insertProfileWithPassword(String email, String name, String role) {
		// bcrypt of "Test1234!" with cost 12
		String hash = "$2a$12$K9P2F5VK8Y4qL3N1mX7uZOdYxWrA6bCe0fHiJkMnPqStUvWxYzABC";
		return jdbc.queryForObject(
				"INSERT INTO profiles (email, name, password_hash, role) VALUES (?,?,?,?) RETURNING id::text",
				String.class, email, name, hash, role);
	}
}
