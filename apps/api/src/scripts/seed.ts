import bcrypt from "bcryptjs";
import { db } from "../db.js";

async function seed(): Promise<void> {
    const organizationName = "DocOps Demo";
    const organizationSlug = "docops-demo";
    const demoUsers = [
        {
            name: "Administrador",
            email: "admin@docops.local",
            password: "Admin123456!",
            role: "admin" as const,
        },
        {
            name: "Gerente",
            email: "manager@docops.local",
            password: "Manager123456!",
            role: "manager" as const,
        },
        {
            name: "Membro",
            email: "member@docops.local",
            password: "Member123456!",
            role: "member" as const,
        },
    ];

    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const organizationResult = await client.query<{
            id: string;
        }>(
            `
        INSERT INTO organizations (name, slug)
        VALUES ($1, $2)
        ON CONFLICT (slug)
        DO UPDATE SET name = EXCLUDED.name
        RETURNING id
      `,
            [organizationName, organizationSlug]
        );

        const organizationId = organizationResult.rows[0].id;

        for (const demoUser of demoUsers) {
            const passwordHash = await bcrypt.hash(demoUser.password, 12);

            await client.query(
                `
            INSERT INTO users (
              organization_id,
              name,
              email,
              password_hash,
              role
            )
            VALUES ($1, $2, $3, $4, $5::user_role)
            ON CONFLICT (organization_id, email)
            DO UPDATE SET
              name = EXCLUDED.name,
              password_hash = EXCLUDED.password_hash,
              role = EXCLUDED.role,
              is_active = TRUE
          `,
                [
                    organizationId,
                    demoUser.name,
                    demoUser.email,
                    passwordHash,
                    demoUser.role,
                ]
            );
        }

        await client.query("COMMIT");

        console.log("Seed executado com sucesso.");
        for (const demoUser of demoUsers) {
            console.log(
                `[${demoUser.role}] E-mail: ${demoUser.email} | Senha: ${demoUser.password}`
            );
        }
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
        await db.end();
    }
}

seed().catch((error) => {
    console.error("Falha ao executar seed:", error);
    process.exit(1);
});