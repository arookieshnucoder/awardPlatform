package wtf.hackhub.application.idea;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.domain.VotingParticipant;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.idea.VotingParticipantRepository;
import java.util.*;
import java.util.regex.*;
import java.util.stream.Collectors;

/**
 * Shared roster identity resolution for persisted nominations and voting.
 * 提供 BD 投票员工资格、组织代码和提名展示资料的查询与兼容补全。
 */
@Service
public class NomineeDirectory {
	private static final Pattern NAME_TOKEN = Pattern.compile("[a-z0-9]+");
	private final ProfileRepository profileRepository;
	private final VotingParticipantRepository participantRepository;
	private final NominationApprovalDirectory approvalDirectory;
	public NomineeDirectory(ProfileRepository profiles, VotingParticipantRepository participants,
			NominationApprovalDirectory approvalDirectory) {
		profileRepository = profiles;
		participantRepository = participants;
		this.approvalDirectory = approvalDirectory;
	}
	/**
	 * 补全历史提名中缺少的被提名人资料，再按当前目录填充展示字段。
	 *
	 * @param attachments 提名附件引用与业务元数据
	 * @param creatorId 提名创建者的账号 ID
	 * @return 补全后的 JSON 数组字符串
	 */
	public String enrichLegacy(String attachments, UUID creatorId) {
		try {
			var mapper = new ObjectMapper();
			var items = attachments == null || attachments.isBlank()
					? mapper.createArrayNode()
					: mapper.readTree(attachments);
			if (!items.isArray())
				throw new IllegalArgumentException("Nomination attachments must be an array");
			boolean hasNomination = false;
			for (var item : items) {
				if (!"nomination".equals(item.path("type").asText()))
					continue;
				hasNomination = true;
				if (!item.hasNonNull("nomineeUserId"))
					((ObjectNode) item).put("nomineeUserId", creatorId.toString());
			}
			if (!hasNomination)
				((com.fasterxml.jackson.databind.node.ArrayNode) items).addObject().put("type", "nomination")
						.put("url", "").put("nomineeUserId", creatorId.toString());
			return enrich(items.toString(), false);
		} catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
			throw new IllegalArgumentException("Invalid nomination attachments");
		}
	}
	/**
	 * 使用被提名人账号与员工目录补全姓名和部门。
	 *
	 * @param attachments 提名资料与附件 JSON，可为空
	 * @param required 是否要求每个被提名人都能解析到部门
	 * @return 补全后的 JSON 数组字符串
	 */
	public String enrich(String attachments, boolean required) {
		if (attachments == null || attachments.isBlank())
			return attachments;
		try {
			var items = new ObjectMapper().readTree(attachments);
			if (!items.isArray())
				throw new IllegalArgumentException("Nomination attachments must be an array");
			for (var item : items) {
				if (!"nomination".equals(item.path("type").asText()))
					continue;
				if (!item.hasNonNull("nomineeUserId") && !required)
					continue;
				var profile = profileRepository.findById(UUID.fromString(item.path("nomineeUserId").asText()));
				var participant = profile.flatMap(this::resolveParticipant);
				if (participant.isEmpty() && required)
					throw new IllegalArgumentException(
							"Nominee department is missing or ambiguous in the associate roster. Please contact an administrator.");
				var nomination = (ObjectNode) item;
				nomination.remove("orgCode");
				nomination.remove("nomineeOrgCode");
				if (participant.isPresent())
					nomination.put("nomineeOrgCode", participant.get().getOrganizationalUnit().trim());
				profile.ifPresent(value -> nomination.put("name", value.getName()));
			}
			return items.toString();
		} catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
			throw new IllegalArgumentException("Invalid nomination attachments");
		}
	}
	/**
	 * 优先从账号部门解析员工资料，缺少部门时尝试员工名单。
	 *
	 * @param profile 待匹配或校验的账号资料
	 * @return 可用于部门判断的员工资料，否则为空
	 */
	public Optional<VotingParticipant> resolveParticipant(Profile profile) {
		if (profile.getOrgCode() != null && !profile.getOrgCode().isBlank()) {
			return Optional.of(new VotingParticipant("profile:" + profile.getId(), profile.getOrgCode().trim(),
					profile.getName(), normalizeIdentity(profile.getName())));
		}
		return resolveRosterParticipant(profile);
	}

	/**
	 * 判断账号能否通过投票资格检查。
	 *
	 * @param profile 待匹配或校验的账号资料
	 * @return 管理员或能匹配员工名单时为 true
	 */
	public boolean isAdminOrRosterParticipant(Profile profile) {
		return profile.getRole() == Profile.Role.ADMIN || isRosterParticipant(profile);
	}

	/**
	 * 判断账号是否能唯一匹配员工名单。
	 *
	 * @param profile 待匹配或校验的账号资料
	 * @return 唯一匹配并具备部门信息时为 true
	 */
	public boolean isRosterParticipant(Profile profile) {
		return resolveRosterParticipant(profile).isPresent();
	}

	/**
	 * Resolve display names with one profile query per showcase page.
	 * 批量补齐 Browse &amp; Vote 展示所需的被提名人姓名。
	 *
	 * @param ideas 待处理的提名实体列表
	 * @return 以提名 ID 为键的展示姓名映射
	 */
	public Map<UUID, String> showcaseNames(List<Idea> ideas) {
		var mapper = new ObjectMapper();
		Map<UUID, UUID> nomineeIds = new HashMap<>();
		for (var idea : ideas) {
			try {
				var attachments = idea.getProjectAttachments();
				var items = attachments == null || attachments.isBlank() ? mapper.createArrayNode() : mapper.readTree(attachments);
				if (!items.isArray()) continue;
				UUID nomineeId = idea.getApprovalStatus() == null ? idea.getCreatedBy() : null;
				for (var item : items) {
					if (!"nomination".equals(item.path("type").asText())) continue;
					if (item.hasNonNull("nomineeUserId")) nomineeId = UUID.fromString(item.path("nomineeUserId").asText());
					break;
				}
				if (nomineeId != null) nomineeIds.put(idea.getId(), nomineeId);
			} catch (com.fasterxml.jackson.core.JsonProcessingException | IllegalArgumentException ignored) {
				// Preserve the existing response for historical records without usable identity metadata.
			}
		}
		if (nomineeIds.isEmpty()) return Map.of();
		Map<UUID, String> byProfile = new HashMap<>();
		for (var profile : profileRepository.findAllById(new HashSet<>(nomineeIds.values()))) {
			String localPart = profile.getEmail().split("@", 2)[0].replaceFirst("(?i)^fixed-term\\.", "");
			var parts = Arrays.stream(localPart.replaceAll("[0-9]", "").split("\\.")).filter(part -> !part.isEmpty()).toList();
			byProfile.put(profile.getId(), parts.size() < 2 ? "" : String.join(" ", parts));
		}
		Map<UUID, String> byIdea = new HashMap<>();
		nomineeIds.forEach((ideaId, profileId) -> {
			if (byProfile.containsKey(profileId)) byIdea.put(ideaId, byProfile.get(profileId));
		});
		return byIdea;
	}

	/**
	 * Resolve an actual roster entry, without treating an account department as
	 * membership.
	 * 按账号邮箱前缀、姓名、审批目录资料依次查找唯一员工。
	 *
	 * @param profile 待匹配或校验的账号资料
	 * @return 匹配成功且有部门的员工记录，否则为空
	 */
	public Optional<VotingParticipant> resolveRosterParticipant(Profile profile) {
		String emailLocalPart = profile.getEmail().split("@", 2)[0].replaceFirst("(?i)^fixed-term[._-]*", "");
		Optional<VotingParticipant> byEmail = uniqueParticipant(normalizeIdentity(emailLocalPart));
		if (byEmail.isPresent())
			return byEmail;

		Optional<VotingParticipant> byName = uniqueParticipant(normalizeIdentity(profile.getName()));
		if (byName.isPresent())
			return byName;

		return approvalDirectory.employee(profile.getId())
				.filter(employee -> employee.email().equalsIgnoreCase(profile.getEmail()))
				.flatMap(employee -> uniqueParticipant(
						participantRepository.findAllByDisplayNameAndOrganizationalUnit(employee.name(), employee.orgUnit())));
	}

	private Optional<VotingParticipant> uniqueParticipant(String normalizedName) {
		if (normalizedName.isBlank())
			return Optional.empty();
		return uniqueParticipant(participantRepository.findAllByNormalizedName(normalizedName));
	}

	private static Optional<VotingParticipant> uniqueParticipant(List<VotingParticipant> matches) {
		return matches.size() == 1 && matches.get(0).getOrganizationalUnit() != null
				&& !matches.get(0).getOrganizationalUnit().isBlank() ? Optional.of(matches.get(0)) : Optional.empty();
	}

	/**
	 * 将邮箱或姓名字符串规范化，用于员工名单查询。
	 *
	 * @param value 待规范化的原始字符串
	 * @return 员工姓名匹配键
	 */
	public static String normalizeIdentity(String value) {
		int slash = value.lastIndexOf('/');
		String englishName = slash >= 0 ? value.substring(slash + 1) : value;
		Matcher matcher = NAME_TOKEN.matcher(englishName.toLowerCase(Locale.ROOT));
		List<String> tokens = matcher.results().map(result -> result.group()).filter(token -> !token.equals("mr"))
				.filter(token -> !token.equals("ms")).filter(token -> !token.equals("mrs"))
				.filter(token -> !token.equals("dr")).sorted(Comparator.naturalOrder()).toList();
		return tokens.stream().collect(Collectors.joining());
	}

	/**
	 * 提取投票规则使用的部门前缀。
	 *
	 * @param organizationalUnit 员工所属的组织单元
	 * @return 标准化后的部门代码
	 */
	public static String departmentCode(String organizationalUnit) {
		organizationalUnit = organizationalUnit.trim();
		int separator = organizationalUnit.indexOf('-');
		return separator < 0 ? organizationalUnit : organizationalUnit.substring(0, separator);
	}

}
