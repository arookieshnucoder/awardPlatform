package wtf.hackhub.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * BD 员工名单中的一条人员资料，对应 voting_participants。
 */
@Entity
@Table(name = "voting_participants")
public class VotingParticipant {

	@Id
	@Column(name = "personnel_number")
	private String personnelNumber;

	@Column(name = "organizational_unit", nullable = false)
	private String organizationalUnit;

	@Column(name = "display_name", nullable = false)
	private String displayName;

	@Column(name = "normalized_name", nullable = false)
	private String normalizedName;

	protected VotingParticipant() {
	}

	/**
	 * 构造名单或账号目录解析得到的员工资料。
	 *
	 * @param personnelNumber 员工名单中的人员编号
	 * @param organizationalUnit 员工所属的组织单元
	 * @param displayName 员工名单中的显示姓名
	 * @param normalizedName 供员工名单匹配的规范化姓名
	 */
	public VotingParticipant(String personnelNumber, String organizationalUnit, String displayName,
			String normalizedName) {
		this.personnelNumber = personnelNumber;
		this.organizationalUnit = organizationalUnit;
		this.displayName = displayName;
		this.normalizedName = normalizedName;
	}

	/**
	 * 读取员工资料标识。
	 *
	 * @return 员工编号或由平台账号构造的内部标识
	 */
	public String getPersonnelNumber() {
		return personnelNumber;
	}

	/**
	 * 读取投票规则使用的部门资料。
	 *
	 * @return 员工所在组织单元
	 */
	public String getOrganizationalUnit() {
		return organizationalUnit;
	}

	/**
	 * 读取名单上的用户显示名。
	 *
	 * @return 员工显示姓名
	 */
	public String getDisplayName() {
		return displayName;
	}

	/**
	 * 读取用于匹配登录资料的姓名键。
	 *
	 * @return 规范化姓名
	 */
	public String getNormalizedName() {
		return normalizedName;
	}
}
