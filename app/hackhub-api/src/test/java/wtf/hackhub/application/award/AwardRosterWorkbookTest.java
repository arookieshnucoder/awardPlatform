package wtf.hackhub.application.award;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.function.Function;
import java.util.stream.Collectors;
import wtf.hackhub.application.idea.NominationApprovalDirectory;

import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class AwardRosterWorkbookTest {
	static MockMultipartFile workbook(String[]... rows) throws IOException {
		try (var book = new XSSFWorkbook(); var bytes = new ByteArrayOutputStream()) {
			var sheet = book.createSheet("Employees");
			var header = sheet.createRow(0);
			var columns = new String[]{"Formatted Name", "Org Unit", "Nominating HoD", "Email"};
			for (int i = 0; i < columns.length; i++) header.createCell(i).setCellValue(columns[i]);
			for (int i = 0; i < rows.length; i++) {
				var row = sheet.createRow(i + 1);
				for (int j = 0; j < rows[i].length; j++) row.createCell(j).setCellValue(rows[i][j]);
			}
			book.write(bytes);
			return new MockMultipartFile("roster", "employees.xlsx",
					"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes.toByteArray());
		}
	}

	@Test
	void resolvesDisplayNamesExternalHeadAndExplicitSelfWithoutAddingOtherIdentities() throws Exception {
		var people = AwardRosterWorkbook.read(workbook(
				new String[]{"Employee", "Unit", "Lead Example", "employee@example.test"},
				new String[]{"Ms. 示例/EXAMPLE Lead", "Unit", "N/A", "lead@example.test"},
				new String[]{"Second", "Unit", "Appukuttan Pillai Vinod", "second@example.test"}));
		assertThat(people).hasSize(4);
		assertThat(people.getFirst().head()).isEqualTo("lead@example.test");
		assertThat(people.get(1).self()).isTrue();
		assertThat(people.get(1).hod()).isTrue();
		assertThat(people.getLast().email()).isEqualTo("vinod.a@in.bosch.com");
		assertThat(people.getLast().employee()).isFalse();
	}

	@Test
	void rejectsAmbiguousEmailsNamesImplicitSelfAndInvalidWorkbook() throws Exception {
		assertThatThrownBy(() -> AwardRosterWorkbook.read(workbook(
				new String[]{"A", "D", "N/A", "person@example.test"},
				new String[]{"B", "D", "N/A", "PERSON@example.test"}))).hasMessageContaining("Row 3: duplicate");
		assertThatThrownBy(() -> AwardRosterWorkbook.read(workbook(
				new String[]{"Lead", "D", "N/A", "one@example.test"},
				new String[]{"Lead", "D", "N/A", "two@example.test"},
				new String[]{"Employee", "D", "Lead", "e@example.test"}))).hasMessageContaining("Row 4: cannot uniquely");
		assertThatThrownBy(() -> AwardRosterWorkbook.read(workbook(
				new String[]{"A", "D", "A", "person@example.test"}))).hasMessageContaining("self approval requires N/A");
		assertThatThrownBy(() -> AwardRosterWorkbook.read(new MockMultipartFile("roster", new byte[]{1})))
				.isInstanceOf(AwardRosterImport.InvalidRoster.class);
	}

	@Test
	void matchesTheReferenceWorkbookWhenAvailableWithoutPrintingEmployeeRecords() throws IOException {
		var path = Path.of("../data/BDCN EE List_11162026.xlsx");
		assumeTrue(Files.isRegularFile(path), "Reference workbook is supplied separately from the API.");
		try (var input = Files.newInputStream(path)) {
			var people = AwardRosterWorkbook.read(new MockMultipartFile("roster", input));
			assertThat(people.stream().filter(AwardRosterWorkbook.Person::employee).count()).isEqualTo(557);
			assertThat(people.stream().filter(AwardRosterWorkbook.Person::hod).count()).isEqualTo(14);
			assertThat(people.stream().filter(AwardRosterWorkbook.Person::self).count()).isEqualTo(1);
			// The historical HoD alias resolves to an employee already present in this workbook.
			assertThat(people.stream().map(AwardRosterWorkbook.Person::email).distinct().count()).isEqualTo(557);
			var employees = people.stream().collect(Collectors.toMap(AwardRosterWorkbook.Person::email, Function.identity()));
			int identicalAssignments = 0;
			try (var reference = getClass().getResourceAsStream("/nomination-roster.json")) {
				for (var original : new ObjectMapper().readTree(reference)) {
					var employee = employees.get(NominationApprovalDirectory.verifiedAddressForRosterKey(original.path("email").asText()));
					if (employee != null && employee.head().equals(NominationApprovalDirectory.verifiedAddressForRosterKey(original.path("hodEmail").asText()))
							&& employee.self() == original.path("allowSelfApproval").asBoolean()) identicalAssignments++;
				}
			}
			assertThat(identicalAssignments).isEqualTo(557);
		}
	}
}
